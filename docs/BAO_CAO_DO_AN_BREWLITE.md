# BÁO CÁO ĐỒ ÁN MÔN HỌC: CÔNG NGHỆ PHẦN MỀM

**Trường Đại học Sài Gòn — Khoa Công nghệ Thông tin**

## BREWLITE — ỨNG DỤNG ĐẶT VÀ THANH TOÁN ĐỒ UỐNG KHÔNG TIỀN MẶT (Mobile-first/PWA)

*Assignment 2: Requirements to Deployment*

| | |
|---|---|
| Sinh viên thực hiện | Phạm Quang Thái — MSSV 3122410381 |
| Giảng viên | ThS. Từ Lãng Phiêu |
| Học kỳ | I — Năm học 2026–2027 |
| Repository | https://github.com/QT1311/BrewLite |
| Frontend production | https://web-production-97f35c81.up.railway.app |
| API / health check | https://api-production-9d99f943.up.railway.app — `GET /health` |
| Video demo | _dán link video_ |

> Báo cáo này tóm tắt và dẫn tới các tạo phẩm trong `docs/`. Nội dung đầy đủ nằm ở các tệp được trích dẫn trong từng mục.

---

## Mục lục

1. [Task 1 — Khai thác và đặc tả yêu cầu](#task-1--khai-thác-và-đặc-tả-yêu-cầu)
2. [Task 2 — Mô hình hóa hệ thống](#task-2--mô-hình-hóa-hệ-thống)
3. [Task 3 — Thiết kế kiến trúc](#task-3--thiết-kế-kiến-trúc)
4. [Task 4 — Triển khai Sprint 1](#task-4--triển-khai-sprint-1)
5. [Task 5 — Triển khai Sprint 2, CI/CD và bàn giao](#task-5--triển-khai-sprint-2-cicd-và-bàn-giao)
6. [Truy vết yêu cầu](#truy-vết-yêu-cầu)
7. [Kết luận và hạn chế](#kết-luận-và-hạn-chế)

---

## Task 1 — Khai thác và đặc tả yêu cầu

### 1.1 Bối cảnh, stakeholder và phạm vi

*Tệp: [`requirements/context-and-scope.md`](requirements/context-and-scope.md)*

**Vấn đề.** Khách mua đồ uống tại quầy phải xếp hàng, gọi món và trả tiền trực tiếp, gây chờ đợi vào giờ cao điểm và khó theo dõi lịch sử đơn. BrewLite cho khách tự xem menu, chọn size/topping, đặt đơn và thanh toán không tiền mặt từ xa rồi đến quầy nhận đồ uống.

| Stakeholder | Mục tiêu | Mối quan tâm chính |
|---|---|---|
| Khách hàng | Đặt và trả tiền nhanh, theo dõi đơn | Dễ dùng trên điện thoại, không bị trừ tiền hai lần |
| Nhân viên quầy | Nhận đơn đúng, đủ, đúng thứ tự | Trạng thái đơn rõ ràng |
| Quản lý cửa hàng | Theo dõi doanh thu, tồn kho | Dữ liệu chính xác, không bán vượt tồn kho |
| Giảng viên | Nghiệm thu đúng tiêu chí | Tài liệu, sơ đồ, mã nguồn nhất quán và truy vết được |
| Nhóm phát triển | Đúng tiến độ, chất lượng | Yêu cầu rõ, CI/CD chạy ổn |
| Đơn vị thanh toán | Xử lý giao dịch ổn định | Idempotency, phản hồi đúng trạng thái |

**Phạm vi.**

| Nhóm | Nội dung |
|---|---|
| Trong MVP | Menu, chi tiết sản phẩm, size/topping, giỏ hàng, đăng ký/đăng nhập JWT, tạo đơn, thanh toán Ví/Thẻ mô phỏng, xác nhận và lịch sử đơn |
| Mở rộng (đã làm thêm) | Màn hình nhân viên và quản trị (FR-19 → FR-24), khuyến mãi và điểm thưởng (FR-18, FR-25), ZaloPay sandbox (FR-26), VNPay sandbox (FR-27) |
| Không thực hiện | Tiền mặt qua hệ thống, ứng dụng native, hoàn tiền và đối soát tự động, push notification, đa chi nhánh |

**Giả định:** mỗi đơn thuộc đúng một khách đã đăng nhập; giá và tồn kho do quản trị nhập; cổng thanh toán MVP là mock nội bộ. **Ràng buộc:** Next.js, NestJS, PostgreSQL, Docker; API dưới 500 ms; làm tuần tự năm task.

**Rủi ro ban đầu và cách xử lý:** bán vượt tồn kho khi đặt đồng thời (→ transaction và optimistic locking, ADR 005); thanh toán lặp (→ `Idempotency-Key`, ADR 006); chậm tiến độ do tài liệu (→ làm tài liệu trước, ADR trước khi code).

### 1.2 Yêu cầu chức năng và phi chức năng

*Tệp: [`requirements/srs.md`](requirements/srs.md) — 27 yêu cầu chức năng (FR-01 → FR-27), 8 yêu cầu phi chức năng (NFR-01 → NFR-08), mỗi yêu cầu có mức MoSCoW và tiêu chí chấp nhận kiểm chứng được.*

| Nhóm | Yêu cầu | Ưu tiên |
|---|---|---|
| Menu, chi tiết, size/topping | FR-01, FR-02, FR-03 | Must |
| Giỏ hàng | FR-04, FR-05, FR-06 | Must |
| Xác thực | FR-07, FR-08, FR-09, FR-19 | Must |
| Đặt đơn, thanh toán | FR-10, FR-11, FR-12, FR-14, FR-13 (Should) | Must / Should |
| Lịch sử, trạng thái đơn | FR-15 (Must), FR-16 (Should), FR-20 (Must) | Must / Should |
| Tồn kho đồng thời | FR-17 | Should |
| Khuyến mãi, điểm, quản trị | FR-18, FR-21 → FR-25 | Should |
| Cổng thanh toán thật (sandbox) | FR-26, FR-27 | Could |
| Hiệu năng | NFR-01 (p95 < 500 ms, đo bằng `npm run test:perf`) | Must |
| Bảo mật | NFR-02 (bcrypt), NFR-03 (validate), NFR-05 (JWT guard) | Must |
| Tính khả dụng | NFR-04 (mobile-first, ≤ 400 px), NFR-07 (`GET /health`) | Must / Should |
| Khả năng triển khai | NFR-06 (`docker compose`), NFR-08 (CI chặn merge) | Should |

Sơ đồ use-case tổng quát:

![Use-case tổng quát](diagrams/usecase-overview.png)

### 1.3 Đặc tả use-case trọng tâm UC-01 — Đặt và thanh toán đơn hàng

*Tệp: [`requirements/use-case-spec.md`](requirements/use-case-spec.md)*

![UC-01](diagrams/usecase-uc01-place-and-pay.png)

| Mục | Nội dung |
|---|---|
| Actor | Khách hàng (chính); cổng thanh toán (phụ) |
| Trigger | Khách bấm **Đặt đơn** trong giỏ hàng |
| Tiền điều kiện | Giỏ có ≥ 1 dòng hợp lệ; đã đăng nhập (JWT còn hạn); API và database hoạt động |
| Hậu điều kiện (thành công) | Đơn `PAID`, đúng 1 giao dịch `SUCCEEDED`, tồn kho đã trừ, giỏ được xoá, điểm thưởng đã cộng |
| Luồng chính | 11 bước: `POST /orders` (validate, trừ kho, tính giá ở server, đơn `PENDING`) → chọn phương thức → `POST /payments` kèm `Idempotency-Key` → đơn `PAID` → màn hình xác nhận → theo dõi trạng thái |
| Luồng thay thế | A1 chưa đăng nhập; A2 rời trang, huỷ đơn; A3 thử lại sau thất bại; A4 gửi lại cùng khoá; A5 mã khuyến mãi; A6 dùng điểm; A7 ZaloPay/VNPay |
| Luồng ngoại lệ | E1/E2 hết hàng (409); E3 dữ liệu sai (400); E4 JWT lỗi (401); E5 cổng từ chối; E6/E7 sai khoá idempotency; E8 trả hai lần (409); E9 đơn người khác (404); E11 mã sai (422); E12 callback sai chữ ký |
| Liên kết | FR-03 → FR-06, FR-08 → FR-18, FR-25 → FR-27; test INT-T01 → T50 |

Hệ thống **làm**: tính giá và giảm giá ở server, giữ tồn kho trong transaction, thanh toán có idempotency, cộng điểm, quản lý trạng thái bằng state machine. Hệ thống **không làm** trong UC-01: tiền mặt, hoàn tiền sau `PAID`, push notification.

---

## Task 2 — Mô hình hóa hệ thống

*Thư mục: [`diagrams/`](diagrams/) — mỗi sơ đồ có tệp nguồn `.puml` và ảnh `.svg` / `.png`.*

### 2.1 Activity diagram (swimlane)

![Activity](diagrams/activity-checkout.png)

Có điểm bắt đầu/kết thúc, hành động của khách và hệ thống, decision/merge, và các nhánh **chưa đăng nhập**, **hết hàng**, **thanh toán thất bại** (thử lại hoặc huỷ), cộng với mã khuyến mãi và đổi điểm.

### 2.2 Sequence diagram

![Sequence](diagrams/sequence-checkout.png)

Lifeline: Customer → Next.js UI → NestJS API → PostgreSQL → Payment Service. Thể hiện kiểm tra JWT, validate, transaction tạo đơn và trừ kho, nhánh `alt` thanh toán thành công/thất bại, idempotency khi gửi lại, callback và truy vấn bù của cổng thật, thông báo kết quả cho người dùng.

### 2.3 Class diagram (domain)

![Class](diagrams/class-domain.png)

Gồm `User`, `Product`, `Order`, `OrderItem`, `Payment`, `Promotion`, `LoyaltyTransaction`, thuộc tính chính, multiplicity và các enum trạng thái (`OrderStatus`, `PaymentStatus`, `PaymentMethod`, `UserRole`).

**Máy trạng thái đơn** (`apps/api/src/orders/order-status.ts`): `PENDING → PAID → PREPARING → READY → COMPLETED`; `PENDING → PAYMENT_FAILED → PAID` khi thử lại; chỉ `PENDING` và `PAYMENT_FAILED` được huỷ (`CANCELLED`); `COMPLETED` và `CANCELLED` là trạng thái cuối.

### 2.4 Mô hình dữ liệu (ERD)

![ERD](diagrams/erd.png)

Bảy bảng khớp entity trong `apps/api/src` và các migration. Điểm đáng chú ý: `payments.idempotency_key` UNIQUE (ADR 006); `loyalty_transactions` có unique index riêng `(order_id, type)` với `type = 'EARN'` để mỗi đơn chỉ cộng điểm một lần; `products.version` phục vụ optimistic locking (ADR 005); `order_items.product_id` là ảnh chụp tại thời điểm đặt nên không đặt khoá ngoại để đơn cũ không đổi khi món bị sửa hoặc ngưng bán.

Ba loại sơ đồ nhất quán với SRS, use-case và mô hình dữ liệu (đối chiếu chi tiết trong [`diagrams/README.md`](diagrams/README.md)).

---

## Task 3 — Thiết kế kiến trúc

*Tệp: [`architecture/README.md`](architecture/README.md), [`architecture/adr/`](architecture/adr/)*

### 3.1 Phương pháp và quyết định kiến trúc

Kiến trúc trình bày theo **C4 mức Container** kết hợp **kiến trúc phân lớp** trong API:

- **Web:** Next.js 15 / React 19, mobile-first, giỏ hàng lưu ở trình duyệt, làm mới trạng thái đơn mỗi 5 giây.
- **API:** NestJS 11, modular monolith gồm các module `products`, `auth`, `orders`, `payments`, `promotions`, `loyalty`, `admin`, `catalog`, `health`; mỗi module có controller, service, entity, DTO.
- **Database:** PostgreSQL 16; schema quản lý bằng migration TypeORM có version (`synchronize` tắt).
- **Thanh toán:** mock nội bộ, ZaloPay sandbox và VNPay sandbox qua một lớp gateway chung.
- **Cấu hình, log, health:** biến môi trường (`.env.example`), log ra stdout, `GET /health` kiểm tra kết nối database và trả `version`.

| ADR | Quyết định |
|---|---|
| 001 | Monorepo với npm workspaces |
| 002 | Modular monolith, không tách microservice |
| 003 | PostgreSQL với TypeORM |
| 004 | JWT lưu trong `localStorage` |
| 005 | Tồn kho: transaction và optimistic locking |
| 006 | Thanh toán: `Idempotency-Key` và khoá dòng đơn |
| 007 | Triển khai production trên Railway |
| 008 | Quản lý schema bằng migration |
| 009 | Chiến lược CD và rollback |
| 010 | Vai trò khách hàng, nhân viên, quản trị |
| 011 | Khuyến mãi và điểm thưởng |
| 012 | ZaloPay sandbox |
| 013 | VNPay sandbox |

**Ưu điểm:** đơn giản để triển khai và kiểm thử, transaction cục bộ đủ cho bài toán tồn kho, ranh giới module rõ. **Hạn chế:** một điểm lỗi cho toàn API, mở rộng ngang phải nhân bản cả khối, log chưa có cấu trúc JSON. **Trade-off:** JWT trong `localStorage` đổi lấy sự đơn giản (rủi ro XSS); optimistic locking tránh nghẽn nhưng cần thử lại khi xung đột; PaaS tiết kiệm công vận hành nhưng phụ thuộc nền tảng.

### 3.2 Deployment diagram

![Deployment](diagrams/deployment-production.png)

Phản ánh đúng nền tảng thực tế: GitHub Actions (CI) → GHCR (registry) → Railway (`web`, `api`, `postgres` trong một project, HTTPS, database không public, volume bền vững), kèm secret, health check và ranh giới local/CI/production. Chi tiết: [`deployment.md`](deployment.md).

---

## Task 4 — Triển khai Sprint 1

### 4.1 Repository

Cấu trúc `apps/web`, `apps/api`, `docs`, `tests`, `.github/workflows`; có `README.md`, `.gitignore`, `.env.example`, `CONTRIBUTING.md` (quy ước nhánh, commit, Definition of Done), mẫu Pull Request và mẫu issue (`bug`, `user-story`). Product Backlog: [`process/backlog.md`](process/backlog.md) và bảng GitHub Projects.

### 4.2 Quản lý tài liệu

Toàn bộ tạo phẩm Task 1–3 nằm trong `docs/` và chỉ thay đổi qua commit/Pull Request có lý do.

### 4.3 MVP Sprint 1

`GET /products`, `GET /products/:id`; màn hình menu mobile-first có trạng thái loading, rỗng và lỗi; dữ liệu mẫu được seed; test tối thiểu cho API và component.

### 4.4 Continuous Integration

Pipeline `.github/workflows/ci.yml`: **Install → Lint (eslint + tsc) → Test → Build** (kèm E2E), chạy khi mở hoặc cập nhật PR vào `main`. Ruleset `protect-main` chặn merge khi check đỏ.

| Minh chứng | Liên kết |
|---|---|
| Pipeline thành công | https://github.com/QT1311/BrewLite/pull/1 |
| Pipeline phát hiện lỗi | https://github.com/QT1311/BrewLite/pull/2 |

Chi tiết: [`process/ci-evidence.md`](process/ci-evidence.md).

---

## Task 5 — Triển khai Sprint 2, CI/CD và bàn giao

### 5.1 Hoàn thiện MVP

Chi tiết sản phẩm (size, topping), giỏ hàng và tổng tiền, đăng ký/đăng nhập JWT, tạo đơn, thanh toán Ví/Thẻ mô phỏng, xác nhận, trạng thái và lịch sử đơn, validate ở cả frontend và backend. Bổ sung: vai trò nhân viên/quản trị, khuyến mãi, điểm thưởng, ZaloPay và VNPay sandbox.

### 5.2 Tích hợp và kiểm thử

| Loại | Số lượng | Công cụ / nơi chạy |
|---|---|---|
| Unit test API | 68 | Jest, `npm test` |
| Integration test API | 50 (INT-T01 → T50) | Jest + PostgreSQL thật, `npm run test:e2e -w apps/api` |
| Unit/component test web | 56 | Vitest + Testing Library |
| End-to-end | Luồng menu → giỏ → đặt đơn → thanh toán → xác nhận | Playwright, `tests/e2e` |
| Hiệu năng | p95 dưới 500 ms | `npm run test:perf` |

Ngoài ra: migration và seed tái tạo được database; `docker-compose.yml` chạy web, API, database; `GET /health`.

### 5.3 Continuous Delivery

`Push/Tag → Lint & Test → Build Docker image → Push GHCR → Deploy Railway → Smoke test → (lỗi) Rollback`:

1. Job `quality` gọi lại CI (lint, test, build, E2E); lỗi thì dừng.
2. Job `build-push` tạo image `brewlite-api`, `brewlite-web` gắn tag **commit SHA** và đẩy lên GHCR.
3. Job `deploy` ghi digest hiện tại, trỏ `production` sang SHA mới và gọi Railway redeploy bằng secret của CI.
4. Migration chạy tự động và an toàn khi API khởi động (ADR 008).
5. Smoke test gọi `/health` và luồng cơ bản; thất bại thì **tự rollback** về digest trước đó.
6. Rollback thủ công: Actions → **Rollback** → nhập SHA hoặc tag (ADR 009).

### 5.4 Triển khai và bàn giao

| Hạng mục | Kết quả |
|---|---|
| URL frontend (HTTPS) | https://web-production-97f35c81.up.railway.app |
| URL API / health | https://api-production-9d99f943.up.railway.app / `GET /health` |
| Database | Railway PostgreSQL, volume bền vững, không có domain công khai |
| Secret | Chỉ nằm trong Railway Variables và GitHub Secrets; không có trong repository hay log CI |
| Release | `v1.0.0`, `v1.2.0` — release notes trong [`release-notes/`](release-notes/) |
| README | Hướng dẫn chạy local, test, build, deploy, rollback |
| Video demo | _dán link_ |
| Sprint Review/Retro | [`process/sprint-review-retrospective.md`](process/sprint-review-retrospective.md) (3 Sprint) |

**Ba Sprint:** Sprint 1 (nền tảng, CI, MVP menu), Sprint 2 (luồng đặt–thanh toán–theo dõi, CD, production), Sprint 3 (nhân viên/quản trị, khuyến mãi, điểm thưởng, cổng sandbox thật).

---

## Truy vết yêu cầu

*Tệp: [`traceability-matrix.md`](traceability-matrix.md)* — liên kết mỗi mã yêu cầu với use-case/user story, sơ đồ, API/code và test. Ví dụ:

| Yêu cầu | Use-case | Thiết kế | Code / API | Test |
|---|---|---|---|---|
| FR-01 | US-01 Xem menu | Activity-01, Class-01 | `GET /products` | API-T01 |
| FR-11, FR-13 | UC-01 Thanh toán | Sequence-01 | `POST /payments` | INT-T06, INT-T09 |
| FR-17 | UC-01 (E1, E2) | Sequence-01, ERD-01 | `POST /orders`, `products.version` | INT-T04, INT-T05 |
| FR-27 | UC-01 (A7) | Sequence-01, ADR 013 | `POST /payments`, `GET /payments/vnpay/ipn` | INT-T40 → T50 |

---

## Kết luận và hạn chế

**Kết quả.** Hệ thống chạy trọn luồng *Menu → Tuỳ chọn → Giỏ hàng → Đặt đơn → Thanh toán → Theo dõi đơn* trên production qua HTTPS, có CI chặn merge lỗi, CD tự động với smoke test và rollback, bộ tài liệu có truy vết đầy đủ, và tích hợp VNPay sandbox hoạt động thật.

**Hạn chế đã biết.**

- ZaloPay sandbox đã có mã và test nhưng chưa thử với khoá sandbox thật (khoá do nhà cung cấp cấp riêng).
- Chưa có hoàn tiền, đối soát tự động và API truy vấn giao dịch VNPay.
- Log chưa có cấu trúc JSON và correlation id.
- JWT lưu trong `localStorage` (xem ADR 004).
- Chưa có quản lý nguyên liệu và công thức pha chế; nằm ngoài phạm vi MVP.

**Hướng phát triển.** Hoàn tiền và đối soát, log có cấu trúc, thông báo đẩy khi đơn sẵn sàng, quản lý nguyên liệu, đa chi nhánh.
