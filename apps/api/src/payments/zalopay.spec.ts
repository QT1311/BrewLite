import { createHmac } from 'crypto';
import {
  buildAppTransId, createOrderMac, hmacSha256, parseCallback, queryOrderMac, verifyCallbackMac, vnDatePrefix,
} from './zalopay';

const KEY1 = 'test-key1-aaaaaaaaaaaaaaaaaaaaaaaa';
const KEY2 = 'test-key2-bbbbbbbbbbbbbbbbbbbbbbbb';

describe('ZaloPay: chữ ký và định dạng', () => {
  it('app_trans_id bắt đầu bằng yymmdd theo giờ Việt Nam (GMT+7) và không quá 40 ký tự', () => {
    // 20:30 UTC ngày 31/12 đã là 03:30 ngày 01/01 ở Việt Nam.
    expect(vnDatePrefix(new Date('2026-12-31T20:30:00Z'))).toBe('270101');
    expect(vnDatePrefix(new Date('2026-11-23T01:00:00Z'))).toBe('261123');
    const id = buildAppTransId(123456789, new Date('2026-11-23T01:00:00Z'), 'abcdef');
    expect(id).toMatch(/^261123_123456789_/);
    expect(id.length).toBeLessThanOrEqual(40);
  });

  it('app_trans_id khác nhau giữa hai lần tạo cho cùng một đơn', () => {
    const a = buildAppTransId(7, new Date('2026-11-23T01:00:00Z'), 'aaaaaa');
    const b = buildAppTransId(7, new Date('2026-11-23T01:00:01Z'), 'bbbbbb');
    expect(a).not.toBe(b);
  });

  it('mac tạo đơn = HMAC-SHA256(key1, app_id|app_trans_id|app_user|amount|app_time|embed_data|item)', () => {
    const input = {
      appId: 2554, appTransId: '261123_9_x', appUser: 'u1', amount: 45000, appTime: 1700000000000, embedData: '{}', item: '[]',
    };
    const expected = createHmac('sha256', KEY1).update('2554|261123_9_x|u1|45000|1700000000000|{}|[]').digest('hex');
    expect(createOrderMac(KEY1, input)).toBe(expected);
    expect(createOrderMac(KEY1, { ...input, amount: 1 })).not.toBe(expected);
  });

  it('mac truy vấn dùng cả key1 làm khoá và làm phần cuối của chuỗi: app_id|app_trans_id|key1', () => {
    expect(queryOrderMac(KEY1, 2554, '261123_9_x')).toBe(hmacSha256(KEY1, `2554|261123_9_x|${KEY1}`));
  });

  it('callback: chữ ký đúng (key2) được chấp nhận, sai chữ ký hoặc sai khoá bị từ chối', () => {
    const data = JSON.stringify({ app_id: 2554, app_trans_id: '261123_9_x', amount: 45000, zp_trans_id: 1 });
    const mac = hmacSha256(KEY2, data);
    expect(verifyCallbackMac(KEY2, data, mac)).toBe(true);
    expect(verifyCallbackMac(KEY2, data, mac.replace(/.$/, mac.endsWith('0') ? '1' : '0'))).toBe(false);
    expect(verifyCallbackMac(KEY1, data, mac)).toBe(false);
    expect(verifyCallbackMac(KEY2, data + ' ', mac)).toBe(false);
    expect(verifyCallbackMac(KEY2, data, '')).toBe(false);
  });

  it('parseCallback trả dữ liệu khi hợp lệ; null khi thiếu trường, JSON hỏng hoặc sai chữ ký', () => {
    const good = JSON.stringify({ app_id: 2554, app_trans_id: '261123_9_x', amount: 45000 });
    expect(parseCallback(KEY2, { data: good, mac: hmacSha256(KEY2, good) })?.app_trans_id).toBe('261123_9_x');
    expect(parseCallback(KEY2, { data: good, mac: 'sai' })).toBeNull();
    expect(parseCallback(KEY2, { data: 123 as unknown as string, mac: 'x' })).toBeNull();
    const broken = '{không phải json';
    expect(parseCallback(KEY2, { data: broken, mac: hmacSha256(KEY2, broken) })).toBeNull();
    const noAmount = JSON.stringify({ app_trans_id: 'a' });
    expect(parseCallback(KEY2, { data: noAmount, mac: hmacSha256(KEY2, noAmount) })).toBeNull();
  });
});
