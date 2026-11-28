import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Hàm thuần cho tích hợp VNPay (cổng thanh toán PAY, môi trường sandbox), không cần mạng nên kiểm thử được.
 * Chữ ký: HMAC-SHA512(hashSecret, chuỗi query đã sắp xếp theo tên tham số và mã hoá URL).
 */
export const VNPAY_EXPIRE_SECONDS = 900;

export const hmacSha512 = (key: string, input: string): string => createHmac('sha512', key).update(input).digest('hex');

/** Mã hoá giá trị như mẫu của VNPay: encodeURIComponent, khoảng trắng thành "+". */
const encode = (v: string): string => encodeURIComponent(v).replace(/%20/g, '+');

/** Chuỗi query chuẩn để ký: bỏ tham số rỗng và các tham số chữ ký, sắp xếp theo tên. */
export function canonicalQuery(params: Record<string, string | number | undefined | null>): string {
  return Object.keys(params)
    .filter((k) => k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType')
    .filter((k) => params[k] !== undefined && params[k] !== null && String(params[k]) !== '')
    .sort()
    .map((k) => `${encode(k)}=${encode(String(params[k]))}`)
    .join('&');
}

export const signParams = (secret: string, params: Record<string, string | number | undefined | null>): string =>
  hmacSha512(secret, canonicalQuery(params));

/** Định dạng yyyyMMddHHmmss theo giờ Việt Nam (GMT+7), dùng cho vnp_CreateDate và vnp_ExpireDate. */
export function vnTimestamp(now: Date = new Date()): string {
  const vn = new Date(now.getTime() + 7 * 3600 * 1000);
  return vn.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/** vnp_TxnRef: duy nhất cho từng lần tạo giao dịch (một đơn có thể thử lại nhiều lần), chỉ gồm chữ và số. */
export function buildTxnRef(orderId: number, now: Date = new Date(), nonce = Math.random().toString(36).slice(2, 6)): string {
  return `BL${orderId}T${now.getTime().toString(36)}${nonce}`.slice(0, 50);
}

export interface VnpayPaymentInput {
  tmnCode: string;
  secret: string;
  baseUrl: string;
  txnRef: string;
  amount: number;
  orderInfo: string;
  returnUrl: string;
  ipAddr: string;
  now?: Date;
}

/** Địa chỉ trang thanh toán VNPay đã ký. vnp_Amount phải nhân 100 (đơn vị nhỏ nhất theo quy định của VNPay). */
export function buildPaymentUrl(i: VnpayPaymentInput): string {
  const now = i.now ?? new Date();
  const params: Record<string, string | number> = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: i.tmnCode,
    vnp_Amount: i.amount * 100,
    vnp_CreateDate: vnTimestamp(now),
    vnp_CurrCode: 'VND',
    vnp_IpAddr: i.ipAddr,
    vnp_Locale: 'vn',
    vnp_OrderInfo: i.orderInfo,
    vnp_OrderType: 'other',
    vnp_ReturnUrl: i.returnUrl,
    vnp_ExpireDate: vnTimestamp(new Date(now.getTime() + VNPAY_EXPIRE_SECONDS * 1000)),
    vnp_TxnRef: i.txnRef,
  };
  return `${i.baseUrl}?${canonicalQuery(params)}&vnp_SecureHash=${signParams(i.secret, params)}`;
}

export interface VnpayResult {
  txnRef: string;
  /** Số tiền theo VND (đã chia 100). */
  amount: number;
  success: boolean;
  responseCode: string;
  transactionNo: string | null;
}

/**
 * Kiểm tra chữ ký và đọc kết quả từ tham số VNPay gửi về (IPN hoặc return URL); null nếu sai chữ ký hoặc thiếu dữ liệu.
 * Thành công khi vnp_ResponseCode và vnp_TransactionStatus (nếu có) đều là "00".
 */
export function parseResult(secret: string, query: Record<string, unknown>): VnpayResult | null {
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(query ?? {})) if (k.startsWith('vnp_') && typeof v === 'string') params[k] = v;
  const given = params.vnp_SecureHash;
  if (!given || !secret) return null;
  const expected = Buffer.from(signParams(secret, params), 'utf8');
  const got = Buffer.from(given.toLowerCase(), 'utf8');
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  const raw = Number(params.vnp_Amount);
  if (!params.vnp_TxnRef || !Number.isFinite(raw) || raw % 100 !== 0) return null;
  const responseCode = params.vnp_ResponseCode ?? '';
  const status = params.vnp_TransactionStatus;
  return {
    txnRef: params.vnp_TxnRef,
    amount: raw / 100,
    success: responseCode === '00' && (status === undefined || status === '00'),
    responseCode,
    transactionNo: params.vnp_TransactionNo ?? null,
  };
}
