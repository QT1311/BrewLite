/**
 * Integration test tích hợp VNPay (sandbox) trên PostgreSQL thật. Không gọi mạng: VNPay chỉ chuyển hướng khách,
 * kết quả (IPN, return URL) được dựng và ký thật bằng hash secret thử nghiệm.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import { AppModule } from '../app.module';
import { Order } from '../orders/order.entity';
import { Payment } from '../payments/payment.entity';
import { signParams } from '../payments/vnpay';
import { Product } from '../products/product.entity';
import { User } from '../users/user.entity';

const SECRET = 'it-vnpay-secret-dddddddddddddddd';

describe('VNPay (integration)', () => {
  let app: INestApplication;
  let db: DataSource;
  const createdUsers: string[] = [];
  const createdProducts: number[] = [];
  const saved: Record<string, string | undefined> = {};

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function newUser(): Promise<string> {
    const email = `it-vnp-${randomUUID()}@test.local`;
    createdUsers.push(email);
    return (await http().post('/auth/register').send({ email, name: 'VNP', password: 'matkhau123' }).expect(201)).body.accessToken;
  }
  async function newOrder(token: string, price = 50000, qty = 1): Promise<number> {
    const p = await db.getRepository(Product).save({ name: `IT vnp ${randomUUID().slice(0, 8)}`, price, stock: 10, category: 'test' });
    createdProducts.push(p.id);
    const res = await http().post('/orders').set(auth(token)).send({ items: [{ productId: p.id, toppings: [], quantity: qty }] }).expect(201);
    return res.body.id;
  }
  const payVnpay = (token: string, orderId: number, key = randomUUID()) =>
    http().post('/payments').set(auth(token)).set('Idempotency-Key', key).send({ orderId, method: 'VNPAY' });
  /** Tham số kết quả VNPay (IPN hoặc return URL) cho một giao dịch, ký bằng secret. */
  const result = (txnRef: string, amountVnd: number, code = '00', secret = SECRET): Record<string, string> => {
    const p = {
      vnp_TmnCode: 'ITCODE', vnp_Amount: String(amountVnd * 100), vnp_TxnRef: txnRef, vnp_ResponseCode: code,
      vnp_TransactionStatus: code === '00' ? '00' : '02', vnp_TransactionNo: '14000009', vnp_OrderInfo: 'IT',
    };
    return { ...p, vnp_SecureHash: signParams(secret, p) };
  };
  const ipn = (q: Record<string, string>) => http().get('/payments/vnpay/ipn').query(q);
  const orderOf = async (id: number) => db.getRepository(Order).findOneByOrFail({ id });
  const refOf = async (orderId: number) => (await db.getRepository(Payment).findOneByOrFail({ orderId })).transactionRef as string;

  beforeAll(async () => {
    for (const k of ['VNPAY_TMN_CODE', 'VNPAY_HASH_SECRET', 'VNPAY_URL']) saved[k] = process.env[k];
    process.env.VNPAY_TMN_CODE = 'ITCODE';
    process.env.VNPAY_HASH_SECRET = SECRET;
    process.env.VNPAY_URL = 'https://sandbox.example/vpcpay.html';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0);
    db = app.get(DataSource);
  });

  afterAll(async () => {
    if (db) {
      await db.getRepository(User).delete({ email: In(createdUsers) });
      if (createdProducts.length) await db.getRepository(Product).delete(createdProducts);
    }
    await app?.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('INT-T40: /payments/methods báo VNPay bật khi đủ cấu hình', async () => {
    expect((await http().get('/payments/methods').expect(200)).body.vnpay).toBe(true);
  });

  it('INT-T41: thanh toán VNPAY tạo giao dịch PENDING, trả URL đã ký (amount x100), đơn vẫn PENDING', async () => {
    const token = await newUser();
    const id = await newOrder(token, 45000);
    const res = await payVnpay(token, id).expect(201);
    expect(res.body).toMatchObject({ status: 'PENDING', orderStatus: 'PENDING', method: 'VNPAY' });
    const url = new URL(res.body.paymentUrl);
    expect(url.origin + url.pathname).toBe('https://sandbox.example/vpcpay.html');
    expect(url.searchParams.get('vnp_Amount')).toBe('4500000');
    expect(url.searchParams.get('vnp_TxnRef')).toBe(res.body.transactionRef);
    expect(url.searchParams.get('vnp_ReturnUrl')).toMatch(new RegExp(`/orders/${id}$`));
    expect((await orderOf(id)).status).toBe('PENDING');
  });

  it('INT-T42: cùng Idempotency-Key hoặc bấm lại khi phiên còn hạn dùng lại đúng một giao dịch', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    const key = randomUUID();
    const a = await payVnpay(token, id, key).expect(201);
    const b = await payVnpay(token, id, key).expect(201);
    const c = await payVnpay(token, id).expect(201);
    expect(b.body.paymentId).toBe(a.body.paymentId);
    expect(c.body.paymentId).toBe(a.body.paymentId);
    expect(await db.getRepository(Payment).countBy({ orderId: id })).toBe(1);
  });

  it('INT-T43: IPN đúng chữ ký chuyển đơn sang PAID, cộng điểm; gửi lại trả 02 và không cộng thêm', async () => {
    const token = await newUser();
    const id = await newOrder(token, 50000);
    await payVnpay(token, id).expect(201);
    const ref = await refOf(id);
    expect((await ipn(result(ref, 50000)).expect(200)).body).toEqual({ RspCode: '00', Message: 'Confirm Success' });
    expect((await orderOf(id)).status).toBe('PAID');
    const pay = await db.getRepository(Payment).findOneByOrFail({ orderId: id });
    expect(pay.status).toBe('SUCCEEDED');
    const points = (await http().get('/loyalty/me').set(auth(token)).expect(200)).body.points;
    expect(points).toBeGreaterThan(0);
    expect((await ipn(result(ref, 50000)).expect(200)).body.RspCode).toBe('02');
    expect((await http().get('/loyalty/me').set(auth(token)).expect(200)).body.points).toBe(points);
  });

  it('INT-T44: IPN sai chữ ký (97), sai số tiền (04) hoặc giao dịch lạ (01) bị từ chối, đơn không đổi', async () => {
    const token = await newUser();
    const id = await newOrder(token, 50000);
    await payVnpay(token, id).expect(201);
    const ref = await refOf(id);
    expect((await ipn(result(ref, 50000, '00', 'sai-khoa')).expect(200)).body.RspCode).toBe('97');
    expect((await ipn(result(ref, 1000)).expect(200)).body.RspCode).toBe('04');
    expect((await ipn(result('BL0Tkhonghave', 50000)).expect(200)).body.RspCode).toBe('01');
    expect((await orderOf(id)).status).toBe('PENDING');
  });

  it('INT-T45: IPN báo khách huỷ/thất bại (mã 24) đóng giao dịch, đơn PAYMENT_FAILED, thanh toán lại được', async () => {
    const token = await newUser();
    const id = await newOrder(token, 50000);
    await payVnpay(token, id).expect(201);
    const ref = await refOf(id);
    expect((await ipn(result(ref, 50000, '24')).expect(200)).body.RspCode).toBe('00');
    expect((await orderOf(id)).status).toBe('PAYMENT_FAILED');
    const again = await payVnpay(token, id).expect(201);
    expect(again.body.status).toBe('PENDING');
    expect(again.body.transactionRef).not.toBe(ref);
  });

  it('INT-T46: return URL (web gửi lên) chốt PAID khi IPN chưa tới; người khác hoặc chữ ký sai không chốt được', async () => {
    const token = await newUser();
    const other = await newUser();
    const id = await newOrder(token, 50000);
    await payVnpay(token, id).expect(201);
    const ref = await refOf(id);
    const send = (t: string, params: Record<string, string>) => http().post('/payments/vnpay/return').set(auth(t)).send({ params });
    await send(token, result(ref, 50000, '00', 'sai-khoa')).expect(400);
    await send(other, result(ref, 50000)).expect(404);
    expect((await orderOf(id)).status).toBe('PENDING');
    const ok = await send(token, result(ref, 50000)).expect(200);
    expect(ok.body).toMatchObject({ status: 'SUCCEEDED', orderStatus: 'PAID' });
    expect((await orderOf(id)).status).toBe('PAID');
  });

  it('INT-T47: phiên VNPay quá hạn được đóng khi sync, đơn PAYMENT_FAILED, thanh toán lại được', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    await payVnpay(token, id).expect(201);
    await db.query(`UPDATE payments SET created_at = now() - interval '2 hours' WHERE order_id = $1`, [id]);
    expect((await http().post('/payments/sync').set(auth(token)).send({ orderId: id }).expect(200)).body.status).toBe('FAILED');
    expect((await orderOf(id)).status).toBe('PAYMENT_FAILED');
    expect((await payVnpay(token, id).expect(201)).body.status).toBe('PENDING');
  });

  it('INT-T48: đơn đang chờ VNPay không trả song song bằng ví/ZaloPay và không đổi được mã giảm giá', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    await payVnpay(token, id).expect(201);
    await http().post('/payments').set(auth(token)).set('Idempotency-Key', randomUUID()).send({ orderId: id, method: 'EWALLET' }).expect(409);
    await http().post(`/orders/${id}/promotion`).set(auth(token)).send({ code: 'BREW10' }).expect(409);
  });

  it('INT-T49: huỷ đơn khi đang chờ VNPay đóng phiên; IPN thành công đến muộn được ghi nhận cần hoàn tiền, đơn vẫn CANCELLED', async () => {
    const token = await newUser();
    const id = await newOrder(token, 50000);
    await payVnpay(token, id).expect(201);
    const ref = await refOf(id);
    await http().post(`/orders/${id}/cancel`).set(auth(token)).expect(200);
    expect((await ipn(result(ref, 50000)).expect(200)).body.RspCode).toBe('00');
    expect((await orderOf(id)).status).toBe('CANCELLED');
    const pay = await db.getRepository(Payment).findOneByOrFail({ orderId: id });
    expect(pay.status).toBe('SUCCEEDED');
    expect(pay.failureReason).toMatch(/hoàn tiền/);
  });

  it('INT-T50: chưa cấu hình VNPay thì thanh toán VNPAY trả 503 và /payments/methods báo tắt', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    const keep = process.env.VNPAY_HASH_SECRET;
    delete process.env.VNPAY_HASH_SECRET;
    try {
      expect((await http().get('/payments/methods').expect(200)).body.vnpay).toBe(false);
      await payVnpay(token, id).expect(503);
    } finally {
      process.env.VNPAY_HASH_SECRET = keep;
    }
  });
});
