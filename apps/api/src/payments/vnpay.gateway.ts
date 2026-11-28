import { Injectable } from '@nestjs/common';
import { VnpayResult, buildPaymentUrl, buildTxnRef, parseResult } from './vnpay';

const DEFAULT_URL = 'https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html';

/**
 * VNPay (sandbox mặc định). Cấu hình qua biến môi trường, đọc mỗi lần gọi; thiếu cấu hình thì `isConfigured()` = false.
 *   VNPAY_TMN_CODE (mã website), VNPAY_HASH_SECRET (khoá ký), VNPAY_URL (mặc định sandbox),
 *   WEB_ORIGIN (địa chỉ web để VNPay đưa khách quay lại đúng trang đơn hàng).
 * Không gọi HTTP từ máy chủ: khách được chuyển sang VNPay, kết quả về qua IPN và return URL đều có chữ ký.
 */
@Injectable()
export class VnpayGateway {
  private get tmnCode(): string { return process.env.VNPAY_TMN_CODE ?? ''; }
  private get secret(): string { return process.env.VNPAY_HASH_SECRET ?? ''; }
  private get baseUrl(): string { return process.env.VNPAY_URL || DEFAULT_URL; }

  isConfigured(): boolean {
    return !!(this.tmnCode && this.secret);
  }

  createPayment(input: { orderId: number; amount: number; ipAddr: string }): { txnRef: string; paymentUrl: string } {
    const webOrigin = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
    const txnRef = buildTxnRef(input.orderId);
    const paymentUrl = buildPaymentUrl({
      tmnCode: this.tmnCode,
      secret: this.secret,
      baseUrl: this.baseUrl,
      txnRef,
      amount: input.amount,
      orderInfo: `BrewLite thanh toan don ${input.orderId}`,
      returnUrl: `${webOrigin}/orders/${input.orderId}`,
      ipAddr: input.ipAddr,
    });
    return { txnRef, paymentUrl };
  }

  verify(query: Record<string, unknown>): VnpayResult | null {
    return parseResult(this.secret, query);
  }
}
