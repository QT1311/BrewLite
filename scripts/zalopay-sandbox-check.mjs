#!/usr/bin/env node
/**
 * Kiểm tra nhanh cấu hình ZaloPay sandbox từ máy của bạn (không đụng tới API BrewLite hay CSDL):
 * tạo một đơn 10.000đ bằng khoá trong .env rồi truy vấn lại đơn đó. Không in khoá ra màn hình.
 *
 *   node --env-file=.env scripts/zalopay-sandbox-check.mjs
 *
 * Kết quả mong đợi: "Tạo đơn: return_code 1" kèm địa chỉ trang thanh toán, "Truy vấn: return_code 2 hoặc 3"
 * (đơn mới tạo, chưa ai trả). return_code 1 ở bước tạo = key1 và app_id đúng.
 */
import { createHmac } from 'node:crypto';

const { ZALOPAY_APP_ID: appId, ZALOPAY_KEY1: key1, ZALOPAY_ENDPOINT } = process.env;
const endpoint = (ZALOPAY_ENDPOINT || 'https://sb-openapi.zalopay.vn').replace(/\/$/, '');
if (!appId || !key1) {
  console.error('Thiếu ZALOPAY_APP_ID hoặc ZALOPAY_KEY1 trong .env');
  process.exit(1);
}
const hmac = (k, s) => createHmac('sha256', k).update(s).digest('hex');
const post = async (path, body) => {
  const res = await fetch(`${endpoint}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const vn = new Date(Date.now() + 7 * 3600 * 1000);
const appTransId = `${vn.toISOString().slice(2, 10).replace(/-/g, '')}_check${Date.now().toString(36)}`;
const order = {
  app_id: Number(appId),
  app_user: 'brewlite-check',
  app_trans_id: appTransId,
  app_time: Date.now(),
  amount: 10000,
  description: 'BrewLite - kiem tra cau hinh',
  item: '[]',
  embed_data: JSON.stringify({ preferred_payment_method: [] }),
  bank_code: '',
};
order.mac = hmac(key1, [order.app_id, order.app_trans_id, order.app_user, order.amount, order.app_time, order.embed_data, order.item].join('|'));

try {
  const created = await post('/v2/create', order);
  console.log(`Tạo đơn: HTTP ${created.status}, return_code ${created.json?.return_code}, ${created.json?.return_message ?? ''} ${created.json?.sub_return_message ?? ''}`);
  if (created.json?.order_url) console.log(`Trang thanh toán thử: ${created.json.order_url}`);

  const queried = await post('/v2/query', {
    app_id: Number(appId),
    app_trans_id: appTransId,
    mac: hmac(key1, `${appId}|${appTransId}|${key1}`),
  });
  console.log(`Truy vấn: HTTP ${queried.status}, return_code ${queried.json?.return_code}, ${queried.json?.return_message ?? ''}`);
  process.exit(created.json?.return_code === 1 ? 0 : 1);
} catch (err) {
  console.error(`Không gọi được ZaloPay (${endpoint}): ${err.message}`);
  process.exit(1);
}
