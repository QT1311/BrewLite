import { VNPAY_EXPIRE_SECONDS, buildPaymentUrl, buildTxnRef, canonicalQuery, hmacSha512, parseResult, signParams, vnTimestamp } from './vnpay';

const SECRET = 'test-vnpay-secret-aaaaaaaaaaaaaaaa';

/** Tạo bộ tham số kết quả như VNPay gửi về, đã ký bằng SECRET. */
function signed(extra: Record<string, string> = {}, secret = SECRET): Record<string, string> {
  const p: Record<string, string> = {
    vnp_TmnCode: 'TESTCODE', vnp_Amount: '4500000', vnp_TxnRef: 'BL9Tabc', vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00', vnp_TransactionNo: '14000001', vnp_OrderInfo: 'BrewLite thanh toan don 9', ...extra,
  };
  return { ...p, vnp_SecureHash: signParams(secret, p) };
}

describe('VNPay (hàm thuần)', () => {
  it('canonicalQuery: sắp xếp theo tên, bỏ tham số rỗng và tham số chữ ký, khoảng trắng thành "+"', () => {
    expect(canonicalQuery({ b: '2', a: 'x y', c: '', vnp_SecureHash: 'zzz', vnp_SecureHashType: 'SHA512' })).toBe('a=x+y&b=2');
  });

  it('vnTimestamp: yyyyMMddHHmmss theo giờ Việt Nam (GMT+7)', () => {
    expect(vnTimestamp(new Date('2026-11-27T17:30:05Z'))).toBe('20261128003005');
  });

  it('buildTxnRef: chỉ chữ và số, duy nhất theo từng lần gọi', () => {
    const a = buildTxnRef(9, new Date(1700000000000), 'aaaa');
    expect(a).toMatch(/^BL9T[a-z0-9]+$/);
    expect(buildTxnRef(9, new Date(1700000000001), 'aaaa')).not.toBe(a);
  });

  it('buildPaymentUrl: amount nhân 100, có hạn thanh toán, chữ ký HMAC-SHA512 khớp chuỗi query', () => {
    const now = new Date('2026-11-27T10:00:00Z');
    const url = new URL(buildPaymentUrl({
      tmnCode: 'TESTCODE', secret: SECRET, baseUrl: 'https://sandbox.example/pay', txnRef: 'BL9Tabc', amount: 45000,
      orderInfo: 'BrewLite thanh toan don 9', returnUrl: 'http://localhost:3000/orders/9', ipAddr: '1.2.3.4', now,
    }));
    expect(url.origin + url.pathname).toBe('https://sandbox.example/pay');
    expect(url.searchParams.get('vnp_Amount')).toBe('4500000');
    expect(url.searchParams.get('vnp_ReturnUrl')).toBe('http://localhost:3000/orders/9');
    expect(url.searchParams.get('vnp_CreateDate')).toBe(vnTimestamp(now));
    expect(url.searchParams.get('vnp_ExpireDate')).toBe(vnTimestamp(new Date(now.getTime() + VNPAY_EXPIRE_SECONDS * 1000)));
    const raw = url.search.slice(1);
    const withoutHash = raw.replace(/&vnp_SecureHash=[0-9a-f]+$/, '');
    expect(url.searchParams.get('vnp_SecureHash')).toBe(hmacSha512(SECRET, withoutHash));
  });

  it('parseResult: chữ ký đúng + mã 00 → thành công, số tiền chia lại 100', () => {
    expect(parseResult(SECRET, signed())).toEqual({ txnRef: 'BL9Tabc', amount: 45000, success: true, responseCode: '00', transactionNo: '14000001' });
  });

  it('parseResult: khách huỷ (mã 24) vẫn hợp lệ nhưng không thành công', () => {
    const r = parseResult(SECRET, signed({ vnp_ResponseCode: '24', vnp_TransactionStatus: '02' }));
    expect(r?.success).toBe(false);
    expect(r?.responseCode).toBe('24');
  });

  it('parseResult: sai chữ ký, sai khoá, thiếu chữ ký, sửa số tiền hoặc số tiền lẻ đều bị từ chối', () => {
    expect(parseResult(SECRET, signed({}, 'khac'))).toBeNull();
    expect(parseResult(SECRET, { ...signed(), vnp_Amount: '100' })).toBeNull();
    const { vnp_SecureHash: _drop, ...noHash } = signed();
    expect(parseResult(SECRET, noHash)).toBeNull();
    expect(parseResult('', signed())).toBeNull();
    expect(parseResult(SECRET, signed({ vnp_Amount: '4500050' }))).toBeNull();
  });
});
