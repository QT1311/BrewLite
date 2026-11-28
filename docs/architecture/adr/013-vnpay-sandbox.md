# ADR 013 — Tích hợp VNPay (sandbox) bên cạnh cổng mock và ZaloPay

- **Trạng thái:** Chấp nhận
- **Ngày:** Sau v1.1.0

## Bối cảnh
ADR 012 thêm ZaloPay sandbox, nhưng ZaloPay chỉ cấp `app_id` và khoá sandbox khi liên hệ bộ phận kinh doanh nên không tự đăng ký được. VNPay cho đăng ký merchant môi trường test tại https://pay.vnpaytest.vn/dev-registration (nhận `TmnCode` và `HashSecret` qua email), phù hợp với đồ án làm một mình.

## Quyết định
- **Thêm phương thức `VNPAY`, giữ mock và ZaloPay.** VNPay chỉ bật khi có `VNPAY_TMN_CODE` và `VNPAY_HASH_SECRET`; thiếu thì `POST /payments` với `VNPAY` trả 503 và `GET /payments/methods` báo `vnpay: false` để web ẩn lựa chọn.
- **Luồng:** API tạo giao dịch `PENDING` (`transactionRef` = `vnp_TxnRef`, duy nhất mỗi lần thử), trả URL thanh toán đã ký; web xoá giỏ rồi chuyển khách sang VNPay. Không có lời gọi HTTP từ API tới VNPay.
- **Chữ ký:** HMAC-SHA512 của chuỗi tham số `vnp_*` đã sắp xếp theo tên và mã hoá URL, bỏ tham số rỗng và `vnp_SecureHash`; so sánh thời gian hằng số. `vnp_Amount` là số tiền nhân 100 và số tiền lẻ bị từ chối.
- **Hai đường nhận kết quả, cùng một hàm xử lý idempotent:** (1) IPN `GET /payments/vnpay/ipn` do VNPay gọi, trả `RspCode` theo đặc tả (00, 01, 02, 04, 97); (2) khi khách quay về `WEB_ORIGIN/orders/<id>`, web gửi nguyên các tham số `vnp_*` lên `POST /payments/vnpay/return` (JWT, chỉ chủ đơn). Chữ ký được kiểm tra như IPN nên không giả được kết quả; chạy local không cần địa chỉ công khai.
- **Thành công** khi `vnp_ResponseCode` và `vnp_TransactionStatus` đều là `00` và số tiền khớp. Mã khác (ví dụ 24: khách huỷ) đóng giao dịch `FAILED`, đơn về `PAYMENT_FAILED` và thanh toán lại được.
- **Dùng chung khung với ZaloPay:** khoá dòng đơn, tái dùng phiên còn hạn (cùng phương thức), 409 khi đang chờ cổng khác, hết hạn 15 phút, ghi "Cần hoàn tiền" cho tiền đến muộn khi đơn đã huỷ. Endpoint `POST /payments/sync` (và tên cũ `/payments/zalopay/sync`) chung cho cả hai cổng.
- Không thêm bảng hay cột: dùng lại `payments.redirect_url`; `method` là `varchar(10)` nên `VNPAY` vừa đủ.

## Hệ quả
- (+) Có cổng sandbox tự đăng ký được; luồng chuyển hướng, kết quả bất đồng bộ và chống trùng như thực tế.
- (−) Không gọi API truy vấn giao dịch (`querydr`) và không hoàn tiền; nếu cả IPN lẫn lượt quay về đều lỡ thì đơn chờ hết hạn rồi thanh toán lại. Giao dịch thành công đến muộn được ghi nhận để đối soát thủ công.
- (−) Tên endpoint `zalopay/sync` còn tồn tại để tương thích; có thể bỏ ở bản sau.
