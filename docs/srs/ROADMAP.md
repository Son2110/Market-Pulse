# MarketPulse VN — Active 4-Phase Roadmap

> **Tài liệu nguồn sự thật hiện hành.** Lịch sử các giai đoạn trước (A1–A4, P1–P6) được lưu tại [docs/ROADMAP.md](../ROADMAP.md).

## 1. Sáu quyết định kiến trúc đã duyệt (21/12/2026)

| # | Quyết định | Phạm vi áp dụng |
|---|---|---|
| **1** | Giữ `fixture` làm mặc định cho fresh clone/CI + thêm biến môi trường opt-in `DEFAULT_MARKET_SOURCE=observed`. | `apps/api`, `apps/web` |
| **2** | Kiểm toán có giới hạn trường `volume` (`v`) và cơ chế adjustment của KBS để mở khóa Volume và `change`/`change%` ngày (kèm nhãn trung thực) cho VN30. | Collector + Observed contracts |
| **3** | Giữ nguyên `canonical_*` và `gold_*` sau feature flag; hoãn Gold UI cho tới khi hoàn tất chiều sâu core VN30 + VN-Index. | `apps/api`, `apps/web` |
| **4** | Áp dụng 90-day TTL cho `ingestion_deliveries` ở trạng thái kết thúc (`success`/`failure`) + lưu compact status summary trên candle. | `DATABASE.md`, `ingestion-store.ts` |
| **5** | `packages/contracts` giữ nguyên JSON Schema + Ajv (0 dependency mới); Phase 4 SPA routing dùng `react-router`. | Monorepo packages & `apps/web` |
| **6** | Thực thi **tuần tự nghiêm ngặt: Phase 1 → Phase 2 → Phase 3 → Phase 4**. | Quy trình triển khai |

## 2. Lộ trình thực thi 4 pha nối tiếp

| Pha | Mục tiêu & Deliverables chính | Tiêu chí nghiệm thu (Gate) |
|---|---|---|
| **Phase 1** *(merged)* | Hợp nhất SRS vào `docs/srs/` (PR #58), bổ sung `@marketpulse/contracts` (0 dep mới), single-source symbol registry và semver source validation (PR #59). | Hoàn tất & merged trên `main`. |
| **Phase 2** *(merged)* | Tách `watchlists` khỏi fixture, batch API `GET /api/observed/assets/latest?symbols=…`, 90-day partial TTL + batch `progress()` (PR #60), tách `app/` composition, shared `toMongoJsonSchema` & 5 domain barrels (PR #61). | Hoàn tất & merged trên `main`. |
| **Phase 3** *(đang thực hiện)* | **PR 3A (offline):** mở rộng `eod_runner.py` / `eod_cli.py` theo `--basket core|hot|all`, `--symbols`, `--delay-seconds`, `--continue-on-symbol-error`, `--lock-file`. **PR 3B (web, 0 dependency mới):** biểu đồ SVG VN-Index trên `/market` (fixture + observed, giữ gap break và chuỗi thập phân chính xác) và bảng snapshot VN30 ở chế độ observed qua `GET /api/observed/assets/latest` (1 request, không hiển thị change/%/volume khi chưa audit). Kế tiếp: audit KBS `volume` & adjustment + cổng dữ liệu thật. | Offline unit/contract tests pass; live run chờ cổng nguồn/quyền KBS. |
| **Phase 4** | Chuyển SPA sang `react-router`, hỗ trợ `DEFAULT_MARKET_SOURCE=observed`, mở khóa hiển thị Volume/`change`/`change%` trung thực trên Search/Detail/Overview/Watchlist, và multi-stage Dockerfiles. | E2E Playwright desktop (`1440px`) + mobile (`320px`) và Compose production-like check. |

## 3. Các cổng bên ngoài còn mở (External Gates)

- **Quyền nguồn dữ liệu & phân phối lại (Upstream rights):** Cần xác minh quyền thu thập tự động hằng ngày, lưu trữ dài hạn và hiển thị công khai từ KBS/sở giao dịch.
- **Kích hoạt lịch chạy hằng ngày & nghiệm thu dữ liệu thật:** Chưa tự động hóa cron/scheduler cho tới khi hoàn tất Phase 2–3 và qua kiểm toán `volume` / `adjustmentBasis` / `sourceAsOf`.
- **Mở rộng sau core:** Tin tức (P2.2) và Vàng UI (P1) chỉ mở sau khi core VN30 + VN-Index đạt nghiệm thu dữ liệu thật.
