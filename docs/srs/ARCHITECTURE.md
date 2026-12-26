# MarketPulse VN — Active System Architecture

> **Tài liệu nguồn sự thật hiện hành.** Lịch sử các pha A1–A4 và đề xuất trước đây được lưu tại [docs/SYSTEM_ARCHITECTURE.md](../SYSTEM_ARCHITECTURE.md).

## 1. Tổng quan kiến trúc (Modular Monolith)

MarketPulse VN vận hành theo kiến trúc **modular monolith** gồm hai vai trò tiến trình Node.js (dùng chung image `apps/api`) và các lệnh collector Python chuyên biệt (`services/collector`):

```mermaid
flowchart LR
  Web["apps/web (React + Vite SPA)"] -->|"HTTP /api proxy"| Api["apps/api server (Express)"]
  Collector["services/collector (Python CLI)"] -->|"Bearer INGESTION_SECRET"| Api
  Api -->|"Auth, Watchlists, Reads, Durable Outbox"| Mongo["MongoDB 8.0 (13 collections)"]
  Api -->|"Bounded enqueue"| Redis["Redis 7.4 (BullMQ)"]
  Redis -->|"Jobs + 5s reconciliation"| Worker["apps/api worker (BullMQ + :3002 health)"]
  Worker -->|"Immutable revisions + projections"| Mongo
```

- **API Server (`apps/api/src/server.ts`):** Phục vụ public reads (fixture mặc định; observed và synthetic gold khi bật feature flag), private auth/watchlists và internal ingestion endpoint (`POST/GET /internal/ingestion/deliveries`).
- **Worker (`apps/api/src/worker.ts`):** Tiến trình riêng đọc queue BullMQ và quét outbox `ingestion_deliveries` mỗi 5 giây (`MAX_ATTEMPTS = 3`), ghi immutable revisions và cập nhật projection `*_latest` theo thứ tự xác định. Lắng nghe health trên loopback port `3002` (không publish port Compose).
- **Web SPA (`apps/web`):** React 19 + `react-router` v7 + Vite (`nginx-unprivileged` static bundle trong Compose cổng `5173`), giao tiếp qua `/api` proxy. Hỗ trợ chế độ `fixture` mặc định và `source=observed` (hoặc opt-in runtime `DEFAULT_MARKET_SOURCE=observed` qua `/env-config.js`) đồng bộ qua `SiteHeader`.
- **Collector (`services/collector`):** CLI Python chạy thủ công (`cli.py`, `eod_cli.py`, `vnstock_cli.py`), chuẩn hóa JSON theo schema và đẩy về internal ingestion API.

## 2. Layout hiện tại vs Mục tiêu Phase 1–4

| Thành phần | Hiện tại | Mục tiêu Phase 3–4 |
|---|---|---|
| Shared contracts | Workspace `@marketpulse/contracts` (`packages/contracts/`) + schema JSON Draft 2020-12 tại `packages/schemas/` | Giữ single-source-of-truth khi mở rộng thêm volume/change/analytics |
| API composition & modules | `apps/api/src/app/` (`create-app.ts`, `health-router.ts`), `apps/api/src/platform/mongodb/schema.ts` và domain barrels tại `apps/api/src/modules/{auth,watchlists,market,gold,ingestion}/` | Tiếp tục di chuyển các file nguồn nội bộ vào từng module khi mở rộng tính năng |
| Web routing | `react-router` v7 (`BrowserRouter`, `Routes`, `Link`) chuẩn hóa route `/`, `/stocks/:symbol`, `/market`, `/watchlists`, `/account` + opt-in `DEFAULT_MARKET_SOURCE` | Duy trì hợp đồng URL/query sạch khi mở rộng trang |
| Docker builds | Multi-stage non-root Dockerfiles cho `api` (`node`), `web` (`nginx-unprivileged:1.27-alpine`, cổng `5173`), và `collector` (`python:3.12-slim`) | Kiểm soát bảo mật image & vận hành production-like |

## 3. Ma trận phụ thuộc và lỗi (A4 Foundation)

| Capability | Endpoint health | Phụ thuộc trực tiếp | Hành vi khi suy giảm / mất kết nối |
|---|---|---|---|
| Process liveness | `GET /health/live` | Không probe DB/Redis | Luôn trả `200 { status: "alive" }`. |
| Full readiness | `GET /health/ready` | Mongo + Redis + init | Trả `503` nếu một dependency hoặc init chưa sẵn sàng. |
| Fixture reads | `GET /health/read-ready`, `/health/ready/fixture` | Fixture/catalog đã nạp | Sống sót khi mất MongoDB và Redis sau startup. |
| Auth, Watchlist, Observed/Gold reads | `GET /health/ready/mongo` | MongoDB (+ provider cho watchlist) | Sống sót khi mất Redis; fail-closed `503` khi mất MongoDB và tự phục hồi khi MongoDB trở lại. |
| Internal ingestion accept | `GET /health/ready/ingestion` | MongoDB + `INGESTION_SECRET` | Lưu durable outbox trước khi trả `202`; nếu Redis lỗi/timeout khi enqueue, hoãn cho worker reconciliation. Mất MongoDB trả `503`. |
| Worker reconciliation | Loopback `:3002` | MongoDB + Redis + stores | Trả `503` khi mất Mongo/Redis hoặc reconciliation quá hạn; tự kết nối lại và xử lý outbox. |
| Capabilities snapshot | `GET /health/capabilities` | Trạng thái các capability & flag | Báo cáo trạng thái từng module và feature flag (`OBSERVED_READS_ENABLED`, `GOLD_READS_ENABLED`). |

## 4. Tóm tắt ADR-001 (18/10/2026)

- **Quyết định:** Chọn **incremental modular monolith** với 2 tiến trình Node.js và collector Python tách biệt. Phù hợp với quy mô phát triển tuần tự, dùng chung contract lineage và outbox/revision stores mà không tốn chi phí phân tán của microservices.
- **Đánh đổi đã chấp nhận:** Rate limiter auth (`auth.ts`) hiện giữ in-process; chỉ chuyển sang Redis-backed khi scale nhiều hơn 1 API replica. Các nhánh classification/persistence tách biệt theo family (`fixture-market`, `observed-candle`, `synthetic-gold`) thay vì trừu tượng hóa chung làm mờ quy tắc revision.
