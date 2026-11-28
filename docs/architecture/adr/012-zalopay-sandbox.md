# ADR 012 — Tích hợp ZaloPay (sandbox) bên cạnh cổng mock

- **Trạng thái:** Chấp nhận
- **Ngày:** Sau v1.1.0

## Bối cảnh
Cổng mock (`MockPaymentGateway`) chạy ngay trong API và trả kết quả tức thời, nên chưa thể hiện được thanh toán thực tế: khách rời sang trang của nhà cung cấp, trả xong mới có kết quả, kết quả đến bằng callback giữa hai máy chủ và có thể đến muộn, trùng hoặc không đến. Giảng viên yêu cầu mô phỏng sát hơn. ZaloPay có môi trường sandbox công khai (không trừ tiền thật) nên dùng làm cổng thứ hai.

## Quyết định
- **Giữ mock, thêm phương thức `ZALOPAY`.** Test, CI và demo khi mất mạng vẫn dùng mock. ZaloPay chỉ bật khi có đủ `ZALOPAY_APP_ID`, `ZALOPAY_KEY1`, `ZALOPAY_KEY2`; thiếu thì `POST /payments` với `ZALOPAY` trả 503 và `GET /payments/methods` báo `zalopay: false` để web ẩn lựa chọn.
- **Luồng:** `POST /payments` (có `Idempotency-Key`, JWT) → API gọi `POST {endpoint}/v2/create` → lưu `payments` trạng thái `PENDING` kèm `transaction_ref = app_trans_id` và `redirect_url` → web chuyển khách sang `order_url` → khách trả → ZaloPay gọi `POST /payments/zalopay/callback` → API xác thực chữ ký rồi chuyển đơn sang `PAID` và cộng điểm trong cùng transaction với việc khoá dòng đơn (giống đường mock). Khách quay về `/orders/:id`.
- **Chữ ký (HMAC-SHA256):** tạo đơn và truy vấn dùng `key1`, callback dùng `key2`. Công thức tạo đơn: `app_id|app_trans_id|app_user|amount|app_time|embed_data|item`; truy vấn: `app_id|app_trans_id|key1`; callback: HMAC của chuỗi `data` bằng `key2`, so sánh thời gian hằng số (`timingSafeEqual`). Tài liệu ZaloPay không nêu rõ khoá nào dùng cho phép nào; đã đối chiếu mẫu callback trong tài liệu với `key2` của app thử nghiệm công khai (khớp), còn `key1` cho tạo đơn và truy vấn theo quy ước của ZaloPay.
- **Callback phải an toàn khi lặp, lỡ và đến muộn:** tìm giao dịch theo `app_trans_id` (duy nhất cho từng lần tạo), khoá dòng đơn, giao dịch đã `SUCCEEDED` thì chỉ trả lại `return_code = 1`; số tiền lệch thì từ chối (`return_code = 2`) và không đổi đơn. Callback lỡ (chạy local không có địa chỉ công khai, mạng lỗi) được bù bằng `POST /payments/zalopay/sync`: web gọi mỗi ~15 giây khi đơn chưa thanh toán, API hỏi `POST /v2/query` và chốt kết quả.
- **Một phiên đang mở cho mỗi đơn:** bấm thanh toán ZaloPay lần hai (hoặc quay lại trang) dùng lại phiên cũ, không tạo đơn ZaloPay thứ hai; khi phiên ZaloPay còn hạn, các cách trả khác và việc đổi mã giảm giá/điểm bị từ chối 409 vì số tiền đã cố định bên ZaloPay. Phiên hết hạn (15 phút, `expire_duration_seconds = 900`, thêm 60 giây dung sai) được đóng thành `FAILED` và đơn về `PAYMENT_FAILED` để thanh toán lại.
- **Huỷ đơn khi đang chờ:** đóng phiên chờ thành `FAILED`. Nếu callback thành công đến muộn cho đơn không còn thanh toán được (đã huỷ hoặc đã trả bằng cách khác), giao dịch được ghi `SUCCEEDED` kèm lý do "Cần hoàn tiền" để đối soát; hoàn tiền thật nằm ngoài phạm vi.
- **Cấu hình qua biến môi trường** (`ZALOPAY_ENDPOINT` mặc định sandbox, `ZALOPAY_CALLBACK_URL`, `WEB_ORIGIN` cho `redirecturl`); khoá chỉ ở `.env` và biến môi trường của nền tảng, không commit.
- **Dữ liệu:** migration `AddPaymentRedirectUrl` chỉ thêm cột `redirect_url` (nullable). Trạng thái `PENDING` và phương thức `ZALOPAY` vừa trong cột `varchar(10)` hiện có.

## Hệ quả
- Thanh toán có thêm trạng thái chờ ở mức giao dịch; đơn vẫn dùng đúng máy trạng thái cũ (`PENDING → PAID` hoặc `PAYMENT_FAILED`), nên không đổi ADR 006 (idempotency) hay quy tắc tồn kho.
- Gọi HTTP sang ZaloPay nằm trong transaction đang giữ khoá dòng đơn (timeout 10 giây) để hai request không tạo hai phiên; đủ cho quy mô đồ án, nếu tải lớn nên tách tạo phiên ra ngoài transaction.
- Callback cần địa chỉ công khai: production trên Railway có sẵn; chạy local dùng cơ chế `sync` hoặc một đường hầm (ngrok) cho `ZALOPAY_CALLBACK_URL`.
- Không có hoàn tiền, đối soát tự động hay tokenization; thẻ và ví chỉ dùng dữ liệu thử nghiệm của ZaloPay.

## Phương án đã cân nhắc
- **Thay hẳn mock bằng ZaloPay:** test và CI phải giả lập HTTP, và demo hỏng nếu sandbox gặp sự cố.
- **Tách cổng thanh toán thành container riêng:** thể hiện rõ "Payment Service" nhưng thêm một dịch vụ phải triển khai, theo dõi và vẽ lại deployment diagram mà không thêm giá trị kiểm chứng.
- **Chỉ dựa vào callback:** callback có thể lỡ; truy vấn `sync` là biện pháp ZaloPay khuyến nghị cho trường hợp này.
