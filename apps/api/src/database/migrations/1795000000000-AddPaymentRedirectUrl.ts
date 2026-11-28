import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tích hợp ZaloPay: lưu địa chỉ trang thanh toán của cổng ngoài để mở lại được.
 * Chỉ thêm cột nullable nên tương thích ngược; trạng thái PENDING và phương thức ZALOPAY nằm vừa trong cột varchar(10) hiện có.
 */
export class AddPaymentRedirectUrl1795000000000 implements MigrationInterface {
  name = 'AddPaymentRedirectUrl1795000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "redirect_url" text`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "payments" DROP COLUMN IF EXISTS "redirect_url"`);
  }
}
