# Minh chứng (evidence) — BrewLite

Ảnh chụp màn hình cho Task 4.4 và Task 5.3–5.4.

| Tệp ảnh | Nguồn | Chứng minh |
|---|---|---|
| `ci-pass.png` | https://github.com/QT1311/BrewLite/actions/runs/43693983801 (run CI #3, sau khi merge PR #1) | CI xanh: Lint, Test, Build (Task 4.4) |
| `ci-fail.png` | https://github.com/QT1311/BrewLite/actions/runs/43694273302 (run CI #4 của PR #2) | CI phát hiện lỗi: Test đỏ, Build bị bỏ qua, PR không merge được (NFR-08) |
| `github-actions-cd.png` | https://github.com/QT1311/BrewLite/actions/workflows/cd.yml | Pipeline CD chạy thành công trên `main` và trên tag `v1.2.0` (Task 5.3) |
| `github-release-v1.2.0.png` | https://github.com/QT1311/BrewLite/releases/tag/v1.2.0 | Release và release notes (Task 5.4) |
| `production-health.png` | https://api-production-9d99f943.up.railway.app/health | API và database production hoạt động; `version` là commit SHA đang chạy (`70e49c0…`) |
| `production-web.png` | https://web-production-97f35c81.up.railway.app | Frontend production truy cập qua HTTPS |
| `railway-services.png` | Railway project `brewlite` / `production` | Ba service `api`, `web`, `Postgres` đều Online; Postgres có volume và không có domain công khai |
