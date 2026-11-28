import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, QueryFailedError } from 'typeorm';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { assertTransition, OrderStatus, PAYABLE_STATUSES } from '../orders/order-status';
import { Order } from '../orders/order.entity';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { MockPaymentGateway } from './mock-payment.gateway';
import { Payment } from './payment.entity';
import { ZALOPAY_EXPIRE_SECONDS, buildAppTransId } from './zalopay';
import { VnpayResult } from './vnpay';
import { VnpayGateway } from './vnpay.gateway';
import { ZaloPayGateway } from './zalopay.gateway';

export interface PaymentResult {
  paymentId: number;
  orderId: number;
  status: Payment['status'];
  orderStatus: OrderStatus;
  amount: number;
  method: Payment['method'];
  transactionRef: string | null;
  failureReason: string | null;
  /** Trang thanh toán của cổng ngoài (ZaloPay) để chuyển khách sang; null với thanh toán mock hoặc khi đã xong. */
  paymentUrl: string | null;
  /** Điểm thưởng vừa được cộng cho lần thanh toán này (0 nếu thất bại hoặc là kết quả phát lại). */
  pointsEarned: number;
}

const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;
const INVALID_CALLBACK = { return_code: 2, return_message: 'Invalid' };
const OK_CALLBACK = { return_code: 1, return_message: 'Success' };
const GATEWAY_METHODS: Payment['method'][] = ['ZALOPAY', 'VNPAY'];

export interface VnpayIpnReply { RspCode: string; Message: string }

@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly gateway: MockPaymentGateway,
    private readonly zalopay: ZaloPayGateway,
    private readonly vnpay: VnpayGateway,
    private readonly loyalty: LoyaltyService,
  ) {}

  /** Cổng thanh toán đang bật (web dùng để ẩn/hiện nút ZaloPay, VNPay). */
  methods(): { zalopay: boolean; vnpay: boolean } {
    return { zalopay: this.zalopay.isConfigured(), vnpay: this.vnpay.isConfigured() };
  }

  async pay(userId: number, idempotencyKey: string | undefined, dto: CreatePaymentDto, ipAddr = '127.0.0.1'): Promise<PaymentResult> {
    if (!idempotencyKey || !KEY_RE.test(idempotencyKey)) {
      throw new BadRequestException('Thiếu hoặc sai header Idempotency-Key (8–100 ký tự a-z, 0-9, -, _)');
    }

    // 1) Key đã dùng → trả lại đúng kết quả cũ, không trừ tiền lần nữa.
    const existing = await this.db.getRepository(Payment).findOne({ where: { idempotencyKey } });
    if (existing) return this.replay(existing, userId, dto.orderId);

    if (dto.method === 'ZALOPAY') return this.payWithZaloPay(userId, idempotencyKey, dto);
    if (dto.method === 'VNPAY') return this.payWithVnpay(userId, idempotencyKey, dto, ipAddr);

    try {
      return await this.db.transaction(async (m) => {
        // 2) Khoá dòng đơn hàng: các request thanh toán cùng đơn phải xếp hàng.
        const order = await m.findOne(Order, { where: { id: dto.orderId }, lock: { mode: 'pessimistic_write' } });
        if (!order || order.userId !== userId) throw new NotFoundException('Không tìm thấy đơn hàng');

        // 3) Kiểm tra lại key sau khi có khoá (request song song cùng key có thể vừa ghi xong).
        const again = await m.findOne(Payment, { where: { idempotencyKey } });
        if (again) return this.replay(again, userId, dto.orderId);

        if (!PAYABLE_STATUSES.includes(order.status)) {
          throw new ConflictException(`Đơn #${order.id} đang ở trạng thái ${order.status}, không thể thanh toán`);
        }
        // Đơn đang chờ khách trả ở cổng ngoài thì không cho trả song song bằng cách khác (tránh thu tiền hai lần).
        if (await this.activePendingGatewayPayment(m, order.id)) {
          throw new ConflictException('Đơn đang chờ thanh toán qua cổng ngoài, hãy hoàn tất hoặc đợi hết hạn trước khi chọn cách khác');
        }

        const result = await this.gateway.charge({
          amount: order.total,
          method: dto.method,
          simulateFailure: dto.simulateFailure,
        });

        const payment = await m.save(
          m.create(Payment, {
            idempotencyKey,
            orderId: order.id,
            userId,
            method: dto.method,
            amount: order.total,
            status: result.success ? 'SUCCEEDED' : 'FAILED',
            transactionRef: result.transactionRef,
            failureReason: result.failureReason,
          }),
        );

        const next = result.success ? OrderStatus.PAID : OrderStatus.PAYMENT_FAILED;
        if (next !== order.status) {
          assertTransition(order.status, next);
          order.status = next;
          await m.save(order);
        }
        // Cộng điểm thưởng cùng transaction với việc chuyển đơn sang PAID (FR-18).
        const pointsEarned = result.success ? await this.loyalty.award(m, order) : 0;
        return this.toResult(payment, pointsEarned);
      });
    } catch (err) {
      // 4) Hai request cùng key lọt qua đồng thời → UNIQUE chặn bản ghi thứ hai; trả kết quả của bản ghi đầu.
      if (err instanceof QueryFailedError && (err as QueryFailedError & { code?: string }).code === '23505') {
        const winner = await this.db.getRepository(Payment).findOne({ where: { idempotencyKey } });
        if (winner) return this.replay(winner, userId, dto.orderId);
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // ZaloPay (sandbox): tạo đơn → khách trả ở trang ZaloPay → callback hoặc truy vấn chốt kết quả.
  // ---------------------------------------------------------------------------------------------

  private async payWithZaloPay(userId: number, idempotencyKey: string, dto: CreatePaymentDto): Promise<PaymentResult> {
    if (!this.zalopay.isConfigured()) throw new ServiceUnavailableException('ZaloPay chưa được cấu hình trên máy chủ');
    return this.payWithGateway(userId, idempotencyKey, dto, async (order) => {
      const appTransId = buildAppTransId(order.id);
      const { orderUrl } = await this.zalopay.createOrder({ appTransId, orderId: order.id, userId, amount: order.total });
      return { ref: appTransId, url: orderUrl };
    });
  }

  // ---------------------------------------------------------------------------------------------
  // VNPay (sandbox): ký URL thanh toán → khách trả ở trang VNPay → IPN (server) hoặc return URL (trình duyệt) chốt kết quả.
  // ---------------------------------------------------------------------------------------------

  private async payWithVnpay(userId: number, idempotencyKey: string, dto: CreatePaymentDto, ipAddr: string): Promise<PaymentResult> {
    if (!this.vnpay.isConfigured()) throw new ServiceUnavailableException('VNPay chưa được cấu hình trên máy chủ');
    return this.payWithGateway(userId, idempotencyKey, dto, async (order) => {
      const { txnRef, paymentUrl } = this.vnpay.createPayment({ orderId: order.id, amount: order.total, ipAddr });
      return { ref: txnRef, url: paymentUrl };
    });
  }

  /** Khung chung cho cổng ngoài: khoá đơn, tái dùng phiên còn hạn, tạo phiên mới (PENDING) với địa chỉ chuyển khách sang. */
  private async payWithGateway(
    userId: number,
    idempotencyKey: string,
    dto: CreatePaymentDto,
    create: (order: Order) => Promise<{ ref: string; url: string }>,
  ): Promise<PaymentResult> {
    try {
      return await this.db.transaction(async (m) => {
        const order = await m.findOne(Order, { where: { id: dto.orderId }, lock: { mode: 'pessimistic_write' } });
        if (!order || order.userId !== userId) throw new NotFoundException('Không tìm thấy đơn hàng');

        const again = await m.findOne(Payment, { where: { idempotencyKey } });
        if (again) return this.replay(again, userId, dto.orderId);

        if (!PAYABLE_STATUSES.includes(order.status)) {
          throw new ConflictException(`Đơn #${order.id} đang ở trạng thái ${order.status}, không thể thanh toán`);
        }
        // Đã có phiên còn hạn → dùng lại (bấm hai lần hoặc quay lại trang thanh toán không tạo thêm giao dịch).
        const active = await this.activePendingGatewayPayment(m, order.id);
        if (active) {
          if (active.method === dto.method) return this.toResult(active);
          throw new ConflictException('Đơn đang chờ thanh toán qua cổng khác, hãy hoàn tất hoặc đợi hết hạn trước khi đổi');
        }

        const { ref, url } = await create(order);
        const payment = await m.save(
          m.create(Payment, {
            idempotencyKey,
            orderId: order.id,
            userId,
            method: dto.method,
            amount: order.total,
            status: 'PENDING',
            transactionRef: ref,
            failureReason: null,
            redirectUrl: url,
          }),
        );
        return this.toResult(payment);
      });
    } catch (err) {
      if (err instanceof QueryFailedError && (err as QueryFailedError & { code?: string }).code === '23505') {
        const winner = await this.db.getRepository(Payment).findOne({ where: { idempotencyKey } });
        if (winner) return this.replay(winner, userId, dto.orderId);
      }
      throw err;
    }
  }

  /** VNPay gọi IPN (GET, server-to-server). Trả mã theo đặc tả VNPay: 00 thành công, 01 không thấy đơn, 02 đã xác nhận, 04 sai số tiền, 97 sai chữ ký. */
  async handleVnpayIpn(query: Record<string, unknown>): Promise<VnpayIpnReply> {
    const result = this.vnpay.verify(query);
    if (!result) {
      this.log.warn('IPN VNPay sai chữ ký hoặc dữ liệu hỏng');
      return { RspCode: '97', Message: 'Invalid signature' };
    }
    const code = await this.applyVnpayResult(result);
    return {
      '00': { RspCode: '00', Message: 'Confirm Success' },
      '01': { RspCode: '01', Message: 'Order not found' },
      '02': { RspCode: '02', Message: 'Order already confirmed' },
      '04': { RspCode: '04', Message: 'Invalid amount' },
    }[code.code];
  }

  /**
   * Khách quay về từ VNPay: web gửi nguyên các tham số trên return URL để chốt kết quả khi IPN chưa tới
   * (chạy local không có địa chỉ công khai). Chữ ký được kiểm tra như IPN nên không thể giả kết quả.
   */
  async handleVnpayReturn(userId: number, query: Record<string, unknown>): Promise<PaymentResult> {
    const result = this.vnpay.verify(query);
    if (!result) throw new BadRequestException('Kết quả VNPay không hợp lệ');
    const found = await this.db.getRepository(Payment).findOne({ where: { transactionRef: result.txnRef, method: 'VNPAY' } });
    if (!found || found.userId !== userId) throw new NotFoundException('Không tìm thấy giao dịch');
    const applied = await this.applyVnpayResult(result);
    const payment = await this.db.getRepository(Payment).findOne({ where: { id: found.id } });
    return this.toResult(payment ?? found, applied.points);
  }

  private async applyVnpayResult(r: VnpayResult): Promise<{ code: '00' | '01' | '02' | '04'; points: number }> {
    const found = await this.db.getRepository(Payment).findOne({ where: { transactionRef: r.txnRef, method: 'VNPAY' } });
    if (!found) {
      this.log.warn(`Kết quả VNPay cho giao dịch không có trong hệ thống: ${r.txnRef}`);
      return { code: '01', points: 0 };
    }
    return this.db.transaction(async (m) => {
      const order = await m.findOne(Order, { where: { id: found.orderId }, lock: { mode: 'pessimistic_write' } });
      const payment = await m.findOne(Payment, { where: { id: found.id } });
      if (!order || !payment) return { code: '01' as const, points: 0 };
      if (r.amount !== payment.amount) {
        this.log.error(`Kết quả VNPay lệch số tiền cho ${payment.transactionRef}: nhận ${r.amount}, đơn ${payment.amount}`);
        return { code: '04' as const, points: 0 };
      }
      if (payment.status === 'SUCCEEDED') return { code: '02' as const, points: 0 };
      if (r.success) {
        payment.transactionRef = r.txnRef;
        return { code: '00' as const, points: await this.settleSuccess(m, payment, order) };
      }
      if (payment.status === 'PENDING') {
        await this.markGatewayFailed(m, payment, order, `VNPay: khách chưa thanh toán hoặc giao dịch thất bại (mã ${r.responseCode || 'không rõ'})`);
      }
      return { code: '00' as const, points: 0 };
    });
  }

  /**
   * ZaloPay gọi về sau khi khách trả tiền (server-to-server). Chữ ký sai hoặc giao dịch lạ → return_code 2.
   * Xử lý lặp lại an toàn: callback đến lần hai cho giao dịch đã SUCCEEDED chỉ trả lại thành công.
   */
  async handleZaloPayCallback(body: { data?: unknown; mac?: unknown; type?: unknown }): Promise<{ return_code: number; return_message: string }> {
    const data = this.zalopay.verifyCallback(body);
    if (!data) {
      this.log.warn('Callback ZaloPay sai chữ ký hoặc dữ liệu hỏng');
      return INVALID_CALLBACK;
    }
    const found = await this.db.getRepository(Payment).findOne({ where: { transactionRef: data.app_trans_id, method: 'ZALOPAY' } });
    if (!found) {
      this.log.warn(`Callback ZaloPay cho giao dịch không có trong hệ thống: ${data.app_trans_id}`);
      return INVALID_CALLBACK;
    }
    const accepted = await this.db.transaction(async (m) => {
      const order = await m.findOne(Order, { where: { id: found.orderId }, lock: { mode: 'pessimistic_write' } });
      const payment = await m.findOne(Payment, { where: { id: found.id } });
      if (!order || !payment) return false;
      if (payment.status === 'SUCCEEDED') return true;
      if (data.amount !== payment.amount) {
        this.log.error(`Callback ZaloPay lệch số tiền cho ${payment.transactionRef}: nhận ${data.amount}, đơn ${payment.amount}`);
        return false;
      }
      await this.settleSuccess(m, payment, order);
      return true;
    });
    return accepted ? OK_CALLBACK : INVALID_CALLBACK;
  }

  /**
   * Chốt kết quả khi callback chưa tới (chạy local không có địa chỉ công khai, hoặc callback bị lỡ): hỏi ZaloPay.
   * Web gọi hàm này khi khách quay lại từ trang ZaloPay. Trả null nếu đơn chưa từng thanh toán bằng ZaloPay.
   */
  async syncZaloPay(userId: number, orderId: number): Promise<PaymentResult | null> {
    const payment = await this.db.getRepository(Payment).findOne({
      where: { orderId, userId, method: In(GATEWAY_METHODS) },
      order: { id: 'DESC' },
    });
    if (!payment) return null;
    if (payment.method === 'VNPAY') return this.syncVnpay(payment);
    if (payment.status !== 'PENDING' || !this.zalopay.isConfigured() || !payment.transactionRef) return this.toResult(payment);

    const remote = await this.zalopay.queryOrder(payment.transactionRef);
    return this.db.transaction(async (m) => {
      const order = await m.findOne(Order, { where: { id: orderId }, lock: { mode: 'pessimistic_write' } });
      const current = await m.findOne(Payment, { where: { id: payment.id } });
      if (!order || !current || current.status !== 'PENDING') return this.toResult(current ?? payment);

      if (remote.state === 'PAID' && remote.amount === current.amount) {
        const points = await this.settleSuccess(m, current, order);
        return this.toResult(current, points);
      }
      if (remote.state === 'FAILED' && this.isExpired(current)) {
        await this.markGatewayFailed(m, current, order, 'Hết hạn thanh toán ZaloPay');
        return this.toResult(current);
      }
      return this.toResult(current);
    });
  }

  /** VNPay không có API truy vấn ở đây: kết quả đến từ IPN/return URL; chỉ đóng phiên đã quá hạn để khách thanh toán lại được. */
  private async syncVnpay(payment: Payment): Promise<PaymentResult> {
    if (payment.status !== 'PENDING' || !this.isExpired(payment)) return this.toResult(payment);
    return this.db.transaction(async (m) => {
      const order = await m.findOne(Order, { where: { id: payment.orderId }, lock: { mode: 'pessimistic_write' } });
      const current = await m.findOne(Payment, { where: { id: payment.id } });
      if (!order || !current || current.status !== 'PENDING') return this.toResult(current ?? payment);
      await this.markGatewayFailed(m, current, order, 'Hết hạn thanh toán VNPay');
      return this.toResult(current);
    });
  }

  /** Tiền đã về từ cổng ngoài: chuyển đơn sang PAID và cộng điểm, trong transaction đã khoá đơn. Trả số điểm vừa cộng. */
  private async settleSuccess(m: EntityManager, payment: Payment, order: Order): Promise<number> {
    payment.status = 'SUCCEEDED';
    payment.failureReason = null;
    payment.redirectUrl = null;
    let points = 0;
    if (PAYABLE_STATUSES.includes(order.status)) {
      assertTransition(order.status, OrderStatus.PAID);
      order.status = OrderStatus.PAID;
      await m.save(order);
      points = await this.loyalty.award(m, order);
    } else {
      // Đơn đã huỷ hoặc đã trả bằng cách khác: ghi nhận khoản thu để đối soát và hoàn tiền thủ công.
      payment.failureReason = `Cần hoàn tiền: đã nhận tiền khi đơn ở trạng thái ${order.status}`;
      this.log.error(`Đơn #${order.id} nhận tiền từ cổng ngoài khi ở trạng thái ${order.status}, cần hoàn tiền (${payment.transactionRef})`);
    }
    await m.save(payment);
    return points;
  }

  private async markGatewayFailed(m: EntityManager, payment: Payment, order: Order, reason: string): Promise<void> {
    payment.status = 'FAILED';
    payment.failureReason = reason;
    payment.redirectUrl = null;
    await m.save(payment);
    if (order.status === OrderStatus.PENDING) {
      assertTransition(order.status, OrderStatus.PAYMENT_FAILED);
      order.status = OrderStatus.PAYMENT_FAILED;
      await m.save(order);
    }
  }

  private isExpired(p: Payment): boolean {
    return Date.now() - p.createdAt.getTime() > (ZALOPAY_EXPIRE_SECONDS + 60) * 1000;
  }

  /** Phiên ZaloPay còn hạn của đơn (nếu có). Phiên quá hạn được đóng lại thành FAILED. */
  private async activePendingGatewayPayment(m: EntityManager, orderId: number): Promise<Payment | null> {
    const pending = await m.find(Payment, { where: { orderId, method: In(GATEWAY_METHODS), status: 'PENDING' }, order: { id: 'DESC' } });
    let active: Payment | null = null;
    for (const p of pending) {
      if (this.isExpired(p)) {
        p.status = 'FAILED';
        p.failureReason = `Hết hạn thanh toán ${p.method === 'VNPAY' ? 'VNPay' : 'ZaloPay'}`;
        p.redirectUrl = null;
        await m.save(p);
      } else active ??= p;
    }
    return active;
  }

  private replay(p: Payment, userId: number, orderId: number): PaymentResult {
    if (p.userId !== userId || p.orderId !== orderId) {
      throw new UnprocessableEntityException('Idempotency-Key này đã được dùng cho một yêu cầu khác');
    }
    return this.toResult(p);
  }

  private toResult(p: Payment, pointsEarned = 0): PaymentResult {
    const orderStatus =
      p.status === 'SUCCEEDED' ? OrderStatus.PAID : p.status === 'PENDING' ? OrderStatus.PENDING : OrderStatus.PAYMENT_FAILED;
    return {
      paymentId: p.id,
      orderId: p.orderId,
      status: p.status,
      orderStatus,
      amount: p.amount,
      method: p.method,
      transactionRef: p.transactionRef,
      failureReason: p.failureReason,
      paymentUrl: p.status === 'PENDING' ? p.redirectUrl : null,
      pointsEarned,
    };
  }
}
