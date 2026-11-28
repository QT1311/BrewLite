import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import {
  ZALOPAY_EXPIRE_SECONDS, ZaloPayCallbackData, createOrderMac, parseCallback, queryOrderMac,
} from './zalopay';

export interface ZaloPayOrderInput {
  appTransId: string;
  orderId: number;
  userId: number;
  amount: number;
}

export type ZaloPayState = 'PAID' | 'PENDING' | 'FAILED';

export interface ZaloPayQueryResult {
  state: ZaloPayState;
  amount: number | null;
  zpTransId: number | null;
  message: string;
}

const DEFAULT_ENDPOINT = 'https://sb-openapi.zalopay.vn';
const TIMEOUT_MS = 10000;

/**
 * Client gọi ZaloPay Payment Gateway (sandbox mặc định). Cấu hình qua biến môi trường, đọc mỗi lần gọi
 * để test đổi được giá trị; thiếu cấu hình thì `isConfigured()` = false và API từ chối phương thức ZALOPAY.
 *   ZALOPAY_APP_ID, ZALOPAY_KEY1 (tạo/truy vấn đơn), ZALOPAY_KEY2 (xác thực callback),
 *   ZALOPAY_ENDPOINT (mặc định sandbox), ZALOPAY_CALLBACK_URL (địa chỉ công khai của /payments/zalopay/callback),
 *   WEB_ORIGIN (địa chỉ web để ZaloPay đưa khách quay lại).
 */
@Injectable()
export class ZaloPayGateway {
  private readonly log = new Logger(ZaloPayGateway.name);

  private get appId(): string { return process.env.ZALOPAY_APP_ID ?? ''; }
  private get key1(): string { return process.env.ZALOPAY_KEY1 ?? ''; }
  private get key2(): string { return process.env.ZALOPAY_KEY2 ?? ''; }
  private get endpoint(): string { return (process.env.ZALOPAY_ENDPOINT || DEFAULT_ENDPOINT).replace(/\/$/, ''); }

  isConfigured(): boolean {
    return !!(this.appId && this.key1 && this.key2);
  }

  /** Tạo đơn bên ZaloPay, trả địa chỉ trang thanh toán để chuyển khách sang. */
  async createOrder(input: ZaloPayOrderInput): Promise<{ orderUrl: string }> {
    const webOrigin = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
    const embedData = JSON.stringify({ redirecturl: `${webOrigin}/orders/${input.orderId}`, preferred_payment_method: [] });
    const item = '[]';
    const appTime = Date.now();
    const appUser = `brewlite-user-${input.userId}`;
    const body: Record<string, unknown> = {
      app_id: Number(this.appId),
      app_user: appUser,
      app_trans_id: input.appTransId,
      app_time: appTime,
      amount: input.amount,
      description: `BrewLite - Thanh toan don #${input.orderId}`,
      item,
      embed_data: embedData,
      bank_code: '',
      expire_duration_seconds: ZALOPAY_EXPIRE_SECONDS,
      mac: createOrderMac(this.key1, {
        appId: this.appId, appTransId: input.appTransId, appUser, amount: input.amount, appTime, embedData, item,
      }),
    };
    if (process.env.ZALOPAY_CALLBACK_URL) body.callback_url = process.env.ZALOPAY_CALLBACK_URL;

    const res = await this.post('/v2/create', body);
    if (res.return_code !== 1 || typeof res.order_url !== 'string') {
      this.log.warn(`ZaloPay từ chối tạo đơn: ${res.return_code}/${res.sub_return_code} ${res.sub_return_message ?? res.return_message ?? ''}`);
      throw new BadGatewayException('ZaloPay không tạo được đơn thanh toán, vui lòng thử lại sau');
    }
    return { orderUrl: res.order_url };
  }

  /** Hỏi ZaloPay trạng thái đơn: return_code 1 = đã thanh toán, 3 = đang xử lý, 2 = chưa thanh toán/thất bại. */
  async queryOrder(appTransId: string): Promise<ZaloPayQueryResult> {
    const res = await this.post('/v2/query', {
      app_id: Number(this.appId),
      app_trans_id: appTransId,
      mac: queryOrderMac(this.key1, this.appId, appTransId),
    });
    const message = String(res.return_message ?? '');
    if (res.return_code === 1) {
      return { state: 'PAID', amount: Number(res.amount ?? 0), zpTransId: Number(res.zp_trans_id ?? 0) || null, message };
    }
    if (res.return_code === 3 || res.is_processing === true) return { state: 'PENDING', amount: null, zpTransId: null, message };
    return { state: 'FAILED', amount: null, zpTransId: null, message };
  }

  /** Xác thực chữ ký callback bằng key2; null nếu sai chữ ký hoặc dữ liệu hỏng. */
  verifyCallback(body: { data?: unknown; mac?: unknown }): ZaloPayCallbackData | null {
    return this.key2 ? parseCallback(this.key2, body) : null;
  }

  private async post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await fetch(`${this.endpoint}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      this.log.warn(`Không gọi được ZaloPay ${path}: ${err instanceof Error ? err.message : err}`);
      throw new BadGatewayException('Không kết nối được ZaloPay, vui lòng thử lại sau');
    }
    if (!res.ok) {
      this.log.warn(`ZaloPay ${path} trả HTTP ${res.status}`);
      throw new BadGatewayException('ZaloPay đang gặp sự cố, vui lòng thử lại sau');
    }
    try {
      return (await res.json()) as Record<string, unknown>;
    } catch {
      throw new BadGatewayException('ZaloPay trả dữ liệu không hợp lệ');
    }
  }
}
