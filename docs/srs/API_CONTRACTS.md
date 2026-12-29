# MarketPulse VN — Active API Contracts

> **Tài liệu nguồn sự thật hiện hành.** Quy tắc JSON Schema chi tiết xem tại [docs/DATA_CONTRACT.md](../DATA_CONTRACT.md) và [docs/INGESTION.md](../INGESTION.md).

## 1. Quy ước chung & Feature Flags mặc định

- **Cache header:** Các endpoint API đã đăng ký đặt `Cache-Control: no-store`; fallback `404` cho `/api/*` hiện không đặt header.
- **Feature flags mặc định (`apps/api/src/config.ts`):**
  - `OBSERVED_READS_ENABLED=false` (khi `false`, các route `/api/observed/*` không được đăng ký và trả `404`).
  - `GOLD_READS_ENABLED=false` (khi `false`, các route `/api/gold/quotes/*` trả `404`).
  - `DEFAULT_MARKET_SOURCE=fixture` (tùy chọn `fixture` | `observed`; fail-closed khi khởi động API nếu `DEFAULT_MARKET_SOURCE=observed` nhưng `OBSERVED_READS_ENABLED` khác `"true"`).
  - `INGESTION_SECRET`: chuỗi 64 ký tự hex (nếu bỏ trống, internal ingestion trả `503 ingestion_disabled`).
  - `DEPENDENCY_TIMEOUT_MS=1000` (giới hạn `100`–`10000` ms).
- **Mã lỗi chuẩn:** `400` (`invalid_query`, `invalid_symbol`, `invalid_request`, `invalid_json`, `invalid_contract`, `invalid_delivery_id`), `401` (`unauthorized`, `invalid_credentials`), `404` (`not_found`, `asset_not_found`, `product_not_found`), `409` (`watchlist_already_exists`, `watchlist_full`, `delivery_identity_conflict`, `email_already_registered`), `413` (`payload_too_large`), `415` (`unsupported_media_type`), `429` (`rate_limited`), `500` (`internal_error`), `503` (`not_ready`, `*_unavailable`, `ingestion_disabled`).

## 2. Danh mục Endpoint

### Health & Capabilities (`apps/api/src/health.ts`)

| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `GET` | `/health/live` | Public | Liveness tiến trình (`200 { status: "alive" }`). |
| `GET` | `/health/ready` | Public | Full readiness: Mongo + Redis + init. |
| `GET` | `/health/read-ready`, `/health/ready/fixture` | Public | Fixture readiness (sống sót khi mất Mongo/Redis sau startup). |
| `GET` | `/health/ready/mongo` | Public | Mongo capability readiness (Auth, Watchlist, Observed/Gold reads). |
| `GET` | `/health/ready/ingestion` | Public | Ingestion capability readiness (Mongo + `INGESTION_SECRET`). |
| `GET` | `/health/capabilities` | Public | Snapshot trạng thái các dependency, `defaultMarketSource` và feature flags. |

### Authentication (`apps/api/src/auth.ts`)

| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `POST` | `/api/auth/register` | Public (rate-limited) | Tạo tài khoản cục bộ và cấp session token. |
| `POST` | `/api/auth/login` | Public (rate-limited) | Xác thực email/mật khẩu và cấp session token. |
| `GET` | `/api/auth/me` | Bearer token | Trả thông tin người dùng hiện tại (`200 { user }`). |
| `POST` | `/api/auth/logout` | Bearer token | Thu hồi session hiện tại (`204`). |

### Watchlists (`apps/api/src/watchlists.ts`)

| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `GET` | `/api/watchlists` | Bearer token | Lấy danh sách theo dõi duy nhất của user (`{ data: [] }` hoặc `{ data: [watchlist] }`). |
| `POST` | `/api/watchlists` | Bearer token | Tạo 1 danh sách (`{ name }`, `201`); trả `409` nếu đã tồn tại. |
| `PATCH` | `/api/watchlists/:id` | Bearer token | Đổi tên danh sách thuộc sở hữu user. |
| `DELETE` | `/api/watchlists/:id` | Bearer token | Xóa danh sách (`204`). |
| `PUT` | `/api/watchlists/:id/symbols/:symbol` | Bearer token | Thêm mã (chấp nhận `10` fixture equities `∪` `33` registry equities; tối đa 10 mã). |
| `DELETE` | `/api/watchlists/:id/symbols/:symbol` | Bearer token | Gỡ mã khỏi danh sách. |

### Fixture Market Reads (`apps/api/src/stock-search.ts`, `daily-history.ts`)

| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `GET` | `/api/assets/search?q=…` | Public | Tìm trong đúng 10 cổ phiếu fixture (`marketpulse-fixture`). |
| `GET` | `/api/assets/:symbol/history` | Public | Lịch sử ngày fixture (`interval=1d`, `from`, `to` tùy chọn). |

### Observed Stored Reads (`OBSERVED_READS_ENABLED=true`)

| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `GET` | `/api/observed/assets/search?q=…` | Public | Tìm trong 33 cổ phiếu thuộc `symbol-registry-v1.json` ∩ `OBSERVED_STOCK_REFERENCE_CATALOG`, kèm cờ `hasData: boolean`. |
| `GET` | `/api/observed/assets/:symbol/latest-window` | Public | Khám phá cửa sổ 30 ngày lịch kết thúc ở `tradingDate` mới nhất đã lưu (hỗ trợ 34 mã registry). |
| `GET` | `/api/observed/assets/:symbol/history?from=…&to=…` | Public | Trả nến ngày KBS đã lưu (tối đa 32 ngày / chênh ≤ 31 ngày, `adjustmentBasis: "total_return_adjusted"` cho cổ phiếu / `"not_applicable"` cho chỉ số; `volume` nguyên ≥ 0 `shares` hoặc `null` / `not_available`). |
| `GET` | `/api/observed/assets/:symbol/collection-status?from=…&to=…` | Public | Thống kê số nến theo trạng thái delivery tham chiếu (`non_atomic_read`). |
| `GET` | `/api/observed/assets/latest?symbols=…` | Public | Đọc batch giá mới nhất kèm `previousCandle` (nến liền trước đã lưu, hoặc `null`) cho 1–33 mã cổ phiếu registry (`200`, `400 invalid_query`, `503 observed_latest_unavailable`). |

### Gold Synthetic Reads (`GOLD_READS_ENABLED=true`, API-only)

| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `GET` | `/api/gold/quotes/latest` | Public | Đọc snapshot vàng synthetic mới nhất (`provider`, `product`, `region`, `unit`, `limit`, `page`). |
| `GET` | `/api/gold/quotes/history` | Public | Đọc lịch sử vàng synthetic theo `from`/`to` (`provider` bắt buộc; `product`, `brand`, `purity`, `region`, `unit`, `limit`, `page`). |

### Internal Ingestion (`apps/api/src/ingestion-api.ts`)

| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `POST` | `/internal/ingestion/deliveries` | Bearer `INGESTION_SECRET` | Tiếp nhận payload v1 (`fixture`), v2 (`observed`), hoặc `gold-quotes-v1`; kiểm tra RFC 8785 `payloadDigest`, lưu outbox và trả `202` (hoặc `409` nếu xung đột digest). |
| `GET` | `/internal/ingestion/deliveries/:id` | Bearer `INGESTION_SECRET` | Truy vấn receipt theo `deliveryId` (`^[a-zA-Z0-9_-]{1,100}$`). |

### Event-Driven Real-Time & Threshold Alerts (`REALTIME_STREAM_ENABLED=true`)

| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `POST` | `/api/realtime/ticket` | Bearer token | Cấp WebSocket ticket dùng 1 lần (SHA-256 hash, Redis TTL 30s, tiêu thụ nguyên tử qua `GETDEL`). |
| `GET` | `/api/realtime/ticks/:symbol` | Public | Đọc tick thời gian thực mô phỏng từ MongoDB 8.0 Time Series (`limit` 1..200, `windowMinutes` 1..1440). |
| `WS` | `/ws?ticket=<ticket>` | One-time ticket | Luồng đẩy `tick`/`alert` qua Redis Pub/Sub (max 5 socket/user, heartbeat 30s, backpressure 64 KB / 256 KB). |
| `GET` | `/api/alerts` | Bearer token | Liệt kê các quy tắc cảnh báo ngưỡng giá của user. |
| `GET` | `/api/alerts/events` | Bearer token | Lịch sử cảnh báo đã kích hoạt (`limit` 1..100, TTL 30 ngày). |
| `POST` | `/api/alerts` | Bearer token | Tạo quy tắc (`symbol`, `condition`, `thresholdPrice`, `cooldownSeconds`; tối đa 20 rule/user `409`). |
| `PATCH` | `/api/alerts/:id` | Bearer token | Bật/tắt hoặc sửa ngưỡng/cooldown của quy tắc thuộc user. |
| `DELETE` | `/api/alerts/:id` | Bearer token | Xóa quy tắc cảnh báo (`204`). |
