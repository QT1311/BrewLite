import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Hàm thuần cho tích hợp ZaloPay Payment Gateway (sandbox). Tài liệu: https://docs.zalopay.vn/docs/specs/order-create
 * Tách khỏi lớp gọi HTTP để dễ kiểm thử (không cần mạng).
 *
 * Thời hạn thanh toán của một đơn ZaloPay; cũng là mốc để coi giao dịch PENDING là đã hết hạn.
 */
export const ZALOPAY_EXPIRE_SECONDS = 900;

export const hmacSha256 = (key: string, input: string): string => createHmac('sha256', key).update(input).digest('hex');

/** Ngày yymmdd theo giờ Việt Nam (GMT+7), bắt buộc đứng đầu app_trans_id. */
export function vnDatePrefix(now: Date = new Date()): string {
  const vn = new Date(now.getTime() + 7 * 3600 * 1000);
  return vn.toISOString().slice(2, 10).replace(/-/g, '');
}

/** app_trans_id: tối đa 40 ký tự, duy nhất cho từng lần tạo đơn (một đơn BrewLite có thể thử lại nhiều lần). */
export function buildAppTransId(orderId: number, now: Date = new Date(), nonce = Math.random().toString(36).slice(2, 8)): string {
  return `${vnDatePrefix(now)}_${orderId}_${now.getTime().toString(36)}${nonce}`.slice(0, 40);
}

export interface CreateOrderMacInput {
  appId: number | string;
  appTransId: string;
  appUser: string;
  amount: number;
  appTime: number;
  embedData: string;
  item: string;
}

/** mac tạo đơn = HMAC(key1, app_id|app_trans_id|app_user|amount|app_time|embed_data|item). */
export const createOrderMac = (key1: string, i: CreateOrderMacInput): string =>
  hmacSha256(key1, [i.appId, i.appTransId, i.appUser, i.amount, i.appTime, i.embedData, i.item].join('|'));

/** mac truy vấn đơn = HMAC(key1, app_id|app_trans_id|key1). */
export const queryOrderMac = (key1: string, appId: number | string, appTransId: string): string =>
  hmacSha256(key1, `${appId}|${appTransId}|${key1}`);

/** mac callback = HMAC(key2, data), so sánh thời gian hằng số để tránh lộ thông tin qua thời gian phản hồi. */
export function verifyCallbackMac(key2: string, data: string, mac: string): boolean {
  const expected = Buffer.from(hmacSha256(key2, data), 'utf8');
  const given = Buffer.from(String(mac ?? ''), 'utf8');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export interface ZaloPayCallbackData {
  app_id: number;
  app_trans_id: string;
  amount: number;
  zp_trans_id?: number;
  [k: string]: unknown;
}

/** Trả dữ liệu callback nếu chữ ký đúng và JSON hợp lệ, ngược lại null. */
export function parseCallback(key2: string, body: { data?: unknown; mac?: unknown }): ZaloPayCallbackData | null {
  if (typeof body?.data !== 'string' || typeof body?.mac !== 'string') return null;
  if (!verifyCallbackMac(key2, body.data, body.mac)) return null;
  try {
    const parsed = JSON.parse(body.data) as ZaloPayCallbackData;
    if (typeof parsed.app_trans_id !== 'string' || typeof parsed.amount !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}
