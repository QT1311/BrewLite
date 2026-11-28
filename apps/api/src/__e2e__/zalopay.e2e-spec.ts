/**
 * Integration test tích hợp ZaloPay (sandbox) trên PostgreSQL thật. Không gọi mạng: createOrder/queryOrder của
 * ZaloPayGateway được thay bằng bản giả; chữ ký callback được tính thật bằng key2 thử nghiệm.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import { AppModule } from '../app.module';
import { Order } from '../orders/order.entity';
import { Payment } from '../payments/payment.entity';
import { hmacSha256 } from '../payments/zalopay';
import { ZaloPayGateway, ZaloPayQueryResult } from '../payments/zalopay.gateway';
import { Product } from '../products/product.entity';
import { User } from '../users/user.entity';

const KEY2 = 'it-zalopay-key2-cccccccccccccccc';

describe('ZaloPay (integration)', () => {
  let app: INestApplication;
  let db: DataSource;
  let gateway: ZaloPayGateway;
  let createCalls = 0;
  let queryResult: ZaloPayQueryResult;
  const createdUsers: string[] = [];
  const createdProducts: number[] = [];
  const saved: Record<string, string | undefined> = {};

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function newUser(): Promise<string> {
    const email = `it-zp-${randomUUID()}@test.local`;
    createdUsers.push(email);
    return (await http().post('/auth/register').send({ email, name: 'ZP', password: 'matkhau123' }).expect(201)).body.accessToken;
  }
  async function newOrder(token: string, price = 50000, qty = 1): Promise<number> {
    const p = await db.getRepository(Product).save({ name: `IT zp ${randomUUID().slice(0, 8)}`, price, stock: 10, category: 'test' });
    createdProducts.push(p.id);
    const res = await http().post('/orders').set(auth(token)).send({ items: [{ productId: p.id, toppings: [], quantity: qty }] }).expect(201);
    return res.body.id;
  }
  const payZalo = (token: string, orderId: number, key = randomUUID()) =>
    http().post('/payments').set(auth(token)).set('Idempotency-Key', key).send({ orderId, method: 'ZALOPAY' });
  const callback = (appTransId: string, amount: number, key2 = KEY2) => {
    const data = JSON.stringify({ app_id: 2554, app_trans_id: appTransId, amount, zp_trans_id: 123 });
    return http().post('/payments/zalopay/callback').send({ data, mac: hmacSha256(key2, data), type: 1 });
  };
  const orderOf = async (id: number) => (await db.getRepository(Order).findOneByOrFail({ id }));

  beforeAll(async () => {
    for (const k of ['ZALOPAY_APP_ID', 'ZALOPAY_KEY1', 'ZALOPAY_KEY2']) saved[k] = process.env[k];
    process.env.ZALOPAY_APP_ID = '2554';
    process.env.ZALOPAY_KEY1 = 'it-zalopay-key1-aaaaaaaaaaaaaaaa';
    process.env.ZALOPAY_KEY2 = KEY2;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0);
    db = app.get(DataSource);
    gateway = app.get(ZaloPayGateway);
    jest.spyOn(gateway, 'createOrder').mockImplementation(async (i) => {
      createCalls++;
      return { orderUrl: `https://sandbox.example/pay/${i.appTransId}` };
    });
    jest.spyOn(gateway, 'queryOrder').mockImplementation(async () => queryResult);
  });

  beforeEach(() => {
    createCalls = 0;
    queryResult = { state: 'PENDING', amount: null, zpTransId: null, message: '' };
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

  it('INT-T29: GET /payments/methods báo ZaloPay đã bật khi đủ cấu hình', async () => {
    const res = await http().get('/payments/methods').expect(200);
    expect(res.body).toEqual({ zalopay: true, vnpay: false });
  });

  it('INT-T30: thanh toán ZALOPAY tạo giao dịch PENDING, trả địa chỉ trang ZaloPay, đơn vẫn PENDING', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    const res = await payZalo(token, id).expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.orderStatus).toBe('PENDING');
    expect(res.body.paymentUrl).toMatch(/^https:\/\/sandbox\.example\/pay\//);
    expect(res.body.method).toBe('ZALOPAY');
    expect((await orderOf(id)).status).toBe('PENDING');
  });

  it('INT-T31: cùng Idempotency-Key hoặc bấm lại khi phiên còn hạn không tạo thêm đơn ZaloPay', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    const key = randomUUID();
    const first = await payZalo(token, id, key).expect(201);
    const again = await payZalo(token, id, key).expect(201);
    const otherKey = await payZalo(token, id).expect(201);
    expect(again.body.paymentId).toBe(first.body.paymentId);
    expect(otherKey.body.paymentId).toBe(first.body.paymentId);
    expect(createCalls).toBe(1);
    expect(await db.getRepository(Payment).count({ where: { orderId: id } })).toBe(1);
  });

  it('INT-T32: callback đúng chữ ký chuyển đơn sang PAID, cộng điểm; gửi lại không cộng thêm', async () => {
    const token = await newUser();
    const id = await newOrder(token, 50000, 2); // 100.000đ → 10 điểm
    const res = await payZalo(token, id).expect(201);
    const ok = await callback(res.body.transactionRef, 100000).expect(200);
    expect(ok.body).toEqual({ return_code: 1, return_message: 'Success' });
    expect((await orderOf(id)).status).toBe('PAID');
    const me = await http().get('/loyalty/me').set(auth(token)).expect(200);
    const pointsAfterFirst = me.body.points;
    expect(pointsAfterFirst).toBe(10);
    await callback(res.body.transactionRef, 100000).expect(200);
    const again = await http().get('/loyalty/me').set(auth(token)).expect(200);
    expect(again.body.points).toBe(pointsAfterFirst);
    const pay = await db.getRepository(Payment).findOneByOrFail({ orderId: id });
    expect(pay.status).toBe('SUCCEEDED');
  });

  it('INT-T33: callback sai chữ ký, sai số tiền hoặc giao dịch lạ bị từ chối (return_code 2), đơn không đổi', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    const res = await payZalo(token, id).expect(201);
    expect((await callback(res.body.transactionRef, 50000, 'khoa-sai').expect(200)).body.return_code).toBe(2);
    expect((await callback(res.body.transactionRef, 1).expect(200)).body.return_code).toBe(2);
    expect((await callback('261123_khong-ton-tai', 50000).expect(200)).body.return_code).toBe(2);
    expect((await http().post('/payments/zalopay/callback').send({ data: '{}' }).expect(400)).status).toBe(400);
    expect((await orderOf(id)).status).toBe('PENDING');
  });

  it('INT-T34: khi callback chưa tới, sync hỏi ZaloPay và chốt PAID; chưa trả tiền thì giữ PENDING', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    await payZalo(token, id).expect(201);
    const waiting = await http().post('/payments/zalopay/sync').set(auth(token)).send({ orderId: id }).expect(200);
    expect(waiting.body.status).toBe('PENDING');
    queryResult = { state: 'PAID', amount: 50000, zpTransId: 9, message: 'ok' };
    const done = await http().post('/payments/zalopay/sync').set(auth(token)).send({ orderId: id }).expect(200);
    expect(done.body.status).toBe('SUCCEEDED');
    expect(done.body.orderStatus).toBe('PAID');
    expect((await orderOf(id)).status).toBe('PAID');
  });

  it('INT-T35: sync với số tiền ZaloPay báo lệch không chốt đơn; người khác không sync được đơn của mình', async () => {
    const token = await newUser();
    const other = await newUser();
    const id = await newOrder(token);
    await payZalo(token, id).expect(201);
    queryResult = { state: 'PAID', amount: 1, zpTransId: 9, message: 'ok' };
    const res = await http().post('/payments/zalopay/sync').set(auth(token)).send({ orderId: id }).expect(200);
    expect(res.body.status).toBe('PENDING');
    expect((await orderOf(id)).status).toBe('PENDING');
    const stranger = await http().post('/payments/zalopay/sync').set(auth(other)).send({ orderId: id }).expect(200);
    expect(stranger.body).toEqual({ status: 'NONE' });
  });

  it('INT-T36: phiên ZaloPay quá hạn và ZaloPay báo chưa trả → giao dịch FAILED, đơn PAYMENT_FAILED, thanh toán lại được', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    const first = await payZalo(token, id).expect(201);
    await db.query(`UPDATE payments SET created_at = now() - interval '1 hour' WHERE id = $1`, [first.body.paymentId]);
    queryResult = { state: 'FAILED', amount: null, zpTransId: null, message: 'chưa thanh toán' };
    const res = await http().post('/payments/zalopay/sync').set(auth(token)).send({ orderId: id }).expect(200);
    expect(res.body.status).toBe('FAILED');
    expect((await orderOf(id)).status).toBe('PAYMENT_FAILED');
    const retry = await payZalo(token, id).expect(201);
    expect(retry.body.status).toBe('PENDING');
    expect(retry.body.paymentId).not.toBe(first.body.paymentId);
  });

  it('INT-T37: đơn đang chờ ZaloPay không trả song song bằng ví/thẻ và không đổi được mã giảm giá', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    await payZalo(token, id).expect(201);
    await http().post('/payments').set(auth(token)).set('Idempotency-Key', randomUUID()).send({ orderId: id, method: 'EWALLET' }).expect(409);
    await http().post(`/orders/${id}/promotion`).set(auth(token)).send({ code: 'BREW10' }).expect(409);
    await http().post(`/orders/${id}/points`).set(auth(token)).expect(409);
  });

  it('INT-T38: huỷ đơn khi đang chờ ZaloPay đóng phiên; callback đến muộn được ghi nhận cần hoàn tiền, đơn vẫn CANCELLED', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    const res = await payZalo(token, id).expect(201);
    await http().post(`/orders/${id}/cancel`).set(auth(token)).expect(200);
    await callback(res.body.transactionRef, 50000).expect(200);
    expect((await orderOf(id)).status).toBe('CANCELLED');
    const pay = await db.getRepository(Payment).findOneByOrFail({ orderId: id });
    expect(pay.status).toBe('SUCCEEDED');
    expect(pay.failureReason).toMatch(/hoàn tiền/);
  });

  it('INT-T39: chưa cấu hình ZaloPay thì thanh toán ZALOPAY trả 503 và /payments/methods báo tắt', async () => {
    const token = await newUser();
    const id = await newOrder(token);
    const keep = process.env.ZALOPAY_KEY2;
    delete process.env.ZALOPAY_KEY2;
    try {
      expect((await http().get('/payments/methods').expect(200)).body).toEqual({ zalopay: false, vnpay: false });
      await payZalo(token, id).expect(503);
    } finally {
      process.env.ZALOPAY_KEY2 = keep;
    }
  });
});
