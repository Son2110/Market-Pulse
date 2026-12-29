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

## 5. Design Patterns áp dụng (BE + FE)

- **Backend — Ports & Adapters (Repository Pattern) + shared HTTP read helper (PR #89):**
  - Domain services (`ObservedSearchService`, `ObservedHistoryService`, `GoldReadService`) phụ thuộc vào **Repository Port** (`ObservedMarketRepository`, `GoldReadRepository`) thay vì trực tiếp `mongodb.Db`; constructor vẫn nhận `Db | Repository` để giữ tương thích ngược.
  - Adapter MongoDB (`MongoObservedMarketRepository`, `MongoGoldReadRepository`) đóng gói toàn bộ `projection`, `hint`, `maxTimeMS`, `timeoutMS`, `allowDiskUse: false`, `$facet` và `cursor.close` trong `finally`. Unit test (`apps/api/tests/ports-and-adapters.test.ts`) dùng in-memory fake sạch thay vì mock `Db`.
  - Shared helper `apps/api/src/platform/http/no-store-handler.ts` (`setNoStore`, `handleReadyRead`) chuẩn hóa `Cache-Control: no-store`, `isReady()`, mapping `404` và lỗi `503` đã làm sạch.
- **Frontend — Typed HTTP Gateway (Template Method) + Custom Hook State Machine:**
  - `apps/web/src/lib/http-client.ts` (`fetchJson<T, E>`) đóng khung quy trình bất biến: timeout `AbortController`, `AbortSignal.any`, `cache: "no-store"`, parse JSON, runtime contract guard và map lỗi an toàn cho toàn bộ 6 API client (`news`, `gold-quotes`, `stock-search`, `stock-detail`, `observed-detail`, `observed-market-overview`).
  - `apps/web/src/hooks/useAsyncResource.ts` (`AsyncResourceState<T>` + `useAsyncResource`) hợp nhất `loading | loaded | error`, `AbortController` cleanup, `requestId` guard an toàn với React `<StrictMode>` và `retry()` trên `NewsPage`, `ObservedHotBasket`, `MarketOverview`, `ObservedMarketOverview`.
- **Chủ động không dùng Strategy gộp `fixture` và `observed`:** `fixture` (v1, kiểu `number`, dữ liệu mẫu) và `observed` (v2, chuỗi thập phân `string` + `BigInt`, dữ liệu thật) được tách riêng có chủ đích để ngăn fallback âm thầm và bảo toàn ranh giới trung thực dữ liệu.

## 6. Event-Driven Real-Time Watchlist & Alerts (Phase 8 — PR #91, #92, 8C)

- **Backbone (Hybrid Redis Streams + Pub/Sub):** `worker` chạy `SyntheticTickFeed` (`TickFeedPort`, gắn nhãn `SYNTHETIC REAL-TIME STREAM — NOT LIVE MARKET DATA`) đẩy vào Redis Stream `mp:ticks:stream` (`MAXLEN ~ 10000`). Consumer group `mp-alert-engine` (`XREADGROUP`/`XACK`) ghi micro-batch vào **MongoDB 8.0 Native Time Series** `realtime_price_ticks` (TTL 7 ngày), đánh giá cảnh báo edge-crossing (`compareCanonicalDecimal`) với khóa cooldown nguyên tử Redis `SET NX EX` + quota sliding-minute (`30/phút/user`), rồi publish lên Redis Pub/Sub (`mp:ticks:pub`, `mp:alerts:pub`).
- **WebSocket Gateway (`ws@8.23.4`):** Gắn qua `noServer: true` trên `/ws` (Nginx `location = /ws` có `access_log off` và `proxy_read_timeout 65s`). Xác thực bằng **one-time Redis ticket** (`POST /api/realtime/ticket`, TTL 30s, tiêu thụ nguyên tử bằng `GETDEL`). Tối đa 5 socket/user (`429`), heartbeat `ping/pong` 30s, backpressure `bufferedAmount` (`64 KB` drop tick ưu tiên alert, `256 KB` terminate socket treo) và metrics Prometheus trên `/metrics`.
- **Frontend:** `useRealtimeWatchlist` tự reconnect exponential backoff + jitter, đồng bộ danh sách mã theo dõi, khởi tạo sparkline từ `GET /api/realtime/ticks/:symbol` và hiển thị quản lý ngưỡng + khay cảnh báo tức thời trên `/watchlists`.
