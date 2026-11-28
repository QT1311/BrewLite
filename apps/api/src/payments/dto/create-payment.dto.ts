import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Min } from 'class-validator';

export class CreatePaymentDto {
  @IsInt()
  @Min(1)
  orderId: number;

  @IsIn(['EWALLET', 'CARD', 'ZALOPAY', 'VNPAY'], { message: 'Phương thức phải là EWALLET, CARD, ZALOPAY hoặc VNPAY' })
  method: 'EWALLET' | 'CARD' | 'ZALOPAY' | 'VNPAY';

  @IsOptional()
  @IsBoolean()
  simulateFailure?: boolean;
}

/** Body callback ZaloPay gửi về (server-to-server): data là chuỗi JSON, mac là chữ ký của data. */
export class ZaloPayCallbackDto {
  @IsString()
  data: string;

  @IsString()
  mac: string;

  @IsOptional()
  @IsInt()
  type?: number;
}

export class SyncPaymentDto {
  @IsInt()
  @Min(1)
  orderId: number;
}

/** Các tham số vnp_* trên return URL của VNPay, gửi nguyên văn để máy chủ kiểm tra chữ ký. */
export class VnpayReturnDto {
  @IsObject()
  params: Record<string, unknown>;
}
