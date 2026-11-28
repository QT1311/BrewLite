import { Body, Controller, Get, Headers, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreatePaymentDto, SyncPaymentDto, VnpayReturnDto, ZaloPayCallbackDto } from './dto/create-payment.dto';
import { PaymentsService } from './payments.service';

/** Địa chỉ IPv4 của khách cho VNPay (sau proxy Railway lấy từ X-Forwarded-For); không có thì dùng 127.0.0.1. */
function clientIp(req: AuthedRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim() ?? '';
  const v4 = first.replace(/^::ffff:/, '');
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(v4) ? v4 : '127.0.0.1';
}

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  pay(
    @Req() req: AuthedRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreatePaymentDto,
  ) {
    return this.payments.pay(req.user!.id, key, dto, clientIp(req));
  }

  /** Phương thức đang bật (công khai, không lộ cấu hình): web dùng để hiện nút ZaloPay. */
  @Get('methods')
  methods() {
    return this.payments.methods();
  }

  /** ZaloPay gọi vào đây sau khi khách trả tiền; xác thực bằng chữ ký (key2), không dùng JWT. Luôn HTTP 200. */
  @Post('zalopay/callback')
  @HttpCode(200)
  zaloPayCallback(@Body() body: ZaloPayCallbackDto) {
    return this.payments.handleZaloPayCallback(body);
  }

  /** VNPay gọi IPN (GET) sau khi khách trả tiền; xác thực bằng chữ ký, không dùng JWT. Luôn HTTP 200 với RspCode. */
  @Get('vnpay/ipn')
  vnpayIpn(@Query() query: Record<string, unknown>) {
    return this.payments.handleVnpayIpn(query);
  }

  /** Web gửi nguyên tham số trên return URL khi khách quay lại từ VNPay để chốt kết quả nếu IPN chưa tới. */
  @Post('vnpay/return')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  vnpayReturn(@Req() req: AuthedRequest, @Body() body: VnpayReturnDto) {
    return this.payments.handleVnpayReturn(req.user!.id, body.params);
  }

  /** Web gọi khi khách quay lại từ cổng thanh toán để chốt kết quả nếu callback chưa tới. */
  @Post(['sync', 'zalopay/sync'])
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  async zaloPaySync(@Req() req: AuthedRequest, @Body() dto: SyncPaymentDto) {
    return (await this.payments.syncZaloPay(req.user!.id, dto.orderId)) ?? { status: 'NONE' };
  }
}
