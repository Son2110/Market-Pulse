# MarketPulse VN — Active Roadmap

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

## 2. Lộ trình thực thi các pha nối tiếp

| Pha | Mục tiêu & Deliverables chính | Tiêu chí nghiệm thu (Gate) |
|---|---|---|
| **Phase 1** *(merged)* | Hợp nhất SRS vào `docs/srs/` (PR #58), bổ sung `@marketpulse/contracts` (0 dep mới), single-source symbol registry và semver source validation (PR #59). | Hoàn tất & merged trên `main`. |
| **Phase 2** *(merged)* | Tách `watchlists` khỏi fixture, batch API `GET /api/observed/assets/latest?symbols=…`, 90-day partial TTL + batch `progress()` (PR #60), tách `app/` composition, shared `toMongoJsonSchema` & 5 domain barrels (PR #61). | Hoàn tất & merged trên `main`. |
| **Phase 3** *(merged)* | **PR 3A (merged, #62):** mở rộng `eod_runner.py` / `eod_cli.py` (`--basket`, `--symbols`, `--delay-seconds`, `--continue-on-symbol-error`, `--lock-file`). **PR 3B (merged, #63):** biểu đồ SVG VN-Index trên `/market` và bảng snapshot VN30. **PR 3C (merged, #64):** audit KBS `volume` (`shares`) & `adjustmentBasis` (`total_return_adjusted`), cập nhật schema/contracts/collector/API (`previousCandle` trên `/latest`). Còn mở: cổng quyền dữ liệu thật & lịch chạy. | Offline unit/contract tests pass; live run chờ cổng nguồn/quyền KBS. |
| **Phase 4** *(merged)* | **PR 4A (merged, #65):** hiển thị trung thực Volume (`shares`) và `change`/`change%` trên Detail, Overview VN30 snapshot và Watchlist. **PR 4B (merged, #66):** chuyển SPA sang `react-router` v7 và opt-in `DEFAULT_MARKET_SOURCE=observed`. **PR 4C (merged, #67):** multi-stage non-root Dockerfiles (`api`, `web` Nginx + runtime `/env-config.js`, `collector`) và cập nhật `compose.yaml`. | Hoàn tất & merged trên `main`. |
| **Phase 5** *(merged)* | **PR 5A (merged, #68):** bổ sung độ rộng rổ VN30 đã lưu, Top 5 biến động (tăng/giảm/khối lượng) và bảng VN30 sắp xếp đa cột trên `/market?source=observed` từ 1 batch request hiện có; đồng bộ `PRD.md`. **PR 5B (merged, #69):** xếp hạng observed search (`exact` → `prefix` → khác, ưu tiên `hasData`), lọc sàn / `hasData`, lịch sử tìm gần đây, tóm tắt nhanh và sắp xếp `BigInt` trên Watchlists. **PR 5C (merged, #70):** smoke test CI cho Nginx runtime `/env-config.js` (`DEFAULT_MARKET_SOURCE`, fail-closed) và `/health/capabilities`. | Hoàn tất & merged trên `main`. |
| **Phase 6** *(merged)* | **PR 6A (merged, #71):** giao diện Giá Vàng (`/gold`) đọc 2 API sẵn có (`GET /api/gold/quotes/latest`, `/history`) sau flag `GOLD_READS_ENABLED`, gắn nhãn trung thực synthetic/unit (`VND/lượng`, `VND/chỉ`), cảnh báo `spread_inverted`, lịch sử 32 ngày và xử lý trạng thái tắt `404`. | Hoàn tất & merged trên `main`. Không mở collector vàng thật khi cổng quyền nguồn còn đóng. |
| **Phase 7** *(merged)* | **PR 7A (merged, #73):** tin tức thời sự **link-only** (`GET /api/news` & `/news`). **PR 7B (merged, #74):** profile `scheduler` EOD opt-in tắt mặc định và hoàn thiện `README.md` chuẩn CV/portfolio kèm mục *Data Ethics & Compliance*. | Hoàn tất & merged trên `main`. |
| **Phase 8** *(hoàn tất code)* | **PR 8A (merged, #91):** lõi Event-Driven (Redis Streams + Pub/Sub, MongoDB 8.0 Native Time Series `realtime_price_ticks` TTL 7 ngày, Alert Engine edge-crossing + cooldown Redis + rate-limit, `/api/alerts`, `/api/realtime/ticks/:symbol`). **PR 8B (merged, #92):** WebSocket Gateway (`ws@8.23.4`, ticket `GETDEL` 1 lần, backpressure `bufferedAmount`, heartbeat 30s, metrics Prometheus, Nginx/Vite `/ws` proxy). **PR 8C (PR hiện tại):** giao diện Watchlist real-time + sparklines + quản lý cảnh báo ngưỡng, E2E & cập nhật OpenAPI/SRS/`README.md`. | Unit tests, MongoDB/Redis/WS integration tests, Playwright E2E `1440px` + `320px`, CI xanh. |

## 3. Các cổng bên ngoài còn mở (External Gates)

- **Quyền nguồn dữ liệu & phân phối lại (Upstream rights):** Cần xác minh quyền thu thập tự động hằng ngày, lưu trữ dài hạn và hiển thị công khai từ KBS/sở giao dịch.
- **Kích hoạt lịch chạy hằng ngày & nghiệm thu dữ liệu thật:** Chưa tự động hóa cron/scheduler cho tới khi hoàn tất Phase 2–3 và qua kiểm toán `volume` / `adjustmentBasis` / `sourceAsOf`.
- **Mở rộng sau core:** Tin tức (P2.2) và Vàng UI (P1) chỉ mở sau khi core VN30 + VN-Index đạt nghiệm thu dữ liệu thật.
