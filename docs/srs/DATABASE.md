# MarketPulse VN — Active Database & Cache Specification

> **Tài liệu nguồn sự thật hiện hành.** Chi tiết thuật toán chọn revision và validator schema xem thêm tại [docs/INGESTION.md](../INGESTION.md).

## 1. Tổng quan 13 MongoDB 8.0 Collections

| Collection | `_id` | Indexes (ngoài `_id`) | Validator | Query patterns & bounds chính |
|---|---|---|---|---|
| `users` | `ObjectId` | `{ email: 1 }` (`unique`, `email_unique`) | App-level (`auth.ts`) | `findOne({ email })`, `findOne({ _id })` |
| `sessions` | `ObjectId` | `{ tokenHash: 1 }` (`unique`, `token_hash_unique`), `{ expiresAt: 1 }` (`expireAfterSeconds: 0`, `session_expiry_ttl`) | App-level (`auth.ts`) | `findOne({ tokenHash, expiresAt: { $gt: now } })`, `deleteOne` khi logout |
| `watchlists` | `ObjectId` | `{ userId: 1 }` (`unique`, `watchlist_user_unique`) | App-level (`watchlists.ts`, tách khỏi fixture provider) | `findOne({ userId })`, `findOneAndUpdate` nguyên tử (tối đa 10 mã) |
| `ingestion_deliveries` | `string` (≤ 100 chars) | `{ status: 1, updatedAt: 1 }` (`outbox_nonterminal`), `{ finishedAt: 1 }` (`terminal_deliveries_ttl`, partial TTL 90 ngày cho `success`/`failure`) | `$jsonSchema` (`strict`/`error`) | Worker quét tối đa 100 bản ghi nonterminal; `progress()` gộp batch `PROGRESS_BATCH_SIZE = 25`; `collection-status` đọc `find({ _id: { $in: ids } }).limit(32)` |
| `canonical_assets` | `string` (`assetId`) | — | `$jsonSchema` (`strict`/`error`) | Insert bất biến theo `_id` cho fixture/canonical ingestion |
| `canonical_observations` | `string` | — | `$jsonSchema` (`strict`/`error`) | Insert bất biến theo `_id` cho fixture/canonical ingestion |
| `observed_assets` | `string` (`assetId`, ≤ 32 chars) | — | `$jsonSchema` (`strict`/`error`, `additionalProperties: false`) | Search: `find({ _id: { $in: ids } }, { singleBatch: true }).limit(ids.length)`; Detail: `findOne({ _id })` |
| `observed_candle_revisions` | `SHA-256([barId, contentDigest])` | `{ barId: 1, contentDigest: 1 }` (`unique`, `bar_content_revision`) | `$jsonSchema` (`strict`/`error`, `additionalProperties: false`) | Insert bất biến trước khi cập nhật projection `observed_candles_latest` |
| `observed_candles_latest` | `barId` (64-hex SHA-256) | `{ "record.assetId": 1, "record.tradingDate": 1 }` (`asset_daily_history`) | `$jsonSchema` (`strict`/`error`, `additionalProperties: false`) | `latest-window`: `sort({ "record.tradingDate": -1 }).limit(1)` (`hint: "asset_daily_history"`, CSOT); `history`: range `sort({ "record.tradingDate": 1 }).limit(33)` |
| `gold_assets` | 64-hex SHA-256 | — | `$jsonSchema` (`strict`/`error`, `additionalProperties: false`) | `findOne({ _id })`, `find({ _id: { $in: ids } }).limit(limit)` |
| `gold_quote_revisions` | 64-hex SHA-256 | `{ snapshotId: 1, contentDigest: 1 }` (`unique`, `snapshot_content_revision`) | `$jsonSchema` (`strict`/`error`, `additionalProperties: false`) | Insert bất biến cho mỗi revision |
| `gold_quote_snapshots` | 64-hex `snapshotId` | `{ assetId: 1, "record.time.referenceDate": 1 }` (`asset_reference_history`) | `$jsonSchema` (`strict`/`error`, `additionalProperties: false`) | Aggregation `$match` + `$facet` (`maxTimeMS: 1000`, `allowDiskUse: false`) |
| `gold_quotes_latest` | 64-hex `assetId` | — | `$jsonSchema` (`strict`/`error`, `additionalProperties: false`) | Aggregation `$match` + `$facet` (`maxTimeMS: 1000`, `allowDiskUse: false`) |
| `realtime_price_ticks` *(Time Series)* | auto | `{ "meta.symbol": 1, ts: -1 }` (`symbol_ts_desc`), `expireAfterSeconds: 604800` (7 ngày) | Native MongoDB 8.0 Time Series (`timeField: "ts"`, `metaField: "meta"`, `granularity: "seconds"`) | Micro-batch `insertMany({ ordered: false })`; đọc cửa sổ gần nhất `sort({ ts: -1 }).limit(<=200)` |
| `alert_rules` | `ObjectId` | `{ userId: 1, createdAt: -1 }` (`user_created_desc`), `{ enabled: 1, symbol: 1 }` (`enabled_symbol`) | App-level (`alerts-router.ts`) | Tối đa 20 quy tắc/user, ngưỡng thập phân dương chính xác (`above`/`below`), `lastSide` cho edge-crossing |
| `alert_events` | `ObjectId` | `{ userId: 1, triggeredAt: -1 }` (`user_triggered_desc`), `{ triggeredAt: 1 }` (`expireAfterSeconds: 2592000`, TTL 30 ngày) | App-level (`alert-engine.ts`) | Lưu sự kiện cảnh báo đã kích hoạt sau cooldown + quota rate-limit |

*Ghi chú:* Các truy vấn đọc observed có giới hạn `DEPENDENCY_TIMEOUT_MS` (mặc định `1000 ms`).

## 2. Lý do giữ Ordinary Collections cho EOD thay vì MongoDB Time Series

- MongoDB Time Series không hỗ trợ **unique secondary index** và không hỗ trợ `updateOne(..., { upsert: true })` bằng **aggregation pipeline** trên các trường đo lường (measurement fields).
- Cơ chế EOD của MarketPulse VN dựa trên `$replaceWith` + `$cond` để so sánh đơn điệu `(collectedOrder, contentDigest)` cho từng `barId`, đảm bảo ghi trễ không làm lùi projection mới nhất. Dùng Time Series sẽ phá vỡ ngữ nghĩa hiệu chỉnh (correction semantics) này.

## 3. Quyết định kiến trúc dữ liệu cho Phase 2

1. **90-day TTL cho `ingestion_deliveries` ở trạng thái kết thúc (`success` / `failure`):** Đã triển khai partial TTL index `terminal_deliveries_ttl` (`expireAfterSeconds: 7776000` trên `finishedAt`) để outbox không phình to vô hạn; phần lưu tóm tắt trạng thái thu thập gọn trên candle sẽ bổ sung khi mở rộng lịch sử dài hạn.
2. **Chiến lược biểu diễn kép (Dual-representation) cho số thập phân:** Giữ nguyên canonical decimal `string` trong `raw` / `revisions` (bảo toàn RFC 8785 canonical JSON và SHA-256 digest); chỉ bổ sung trường `Decimal128` ở lớp projection khi cần sort/filter/movers/breadth phía database.
3. **Gộp cập nhật `progress()` theo batch trong `ingestion-store.ts`:** Đã triển khai `PROGRESS_BATCH_SIZE = 25` để gộp cập nhật `counts` theo batch và flush cuối `persist()`, giảm tải ghi MongoDB.
4. **Giữ nguyên `canonical_*` và `gold_*` sau feature flag:** Không xóa các collection này; giữ cách ly hoàn toàn với luồng observed.

## 4. Vai trò Redis 7.4

- **Hiện tại:** Redis chỉ đóng vai trò job transport cho BullMQ (lưu tối đa 1.000 job history; success giữ 1 ngày, failure giữ 7 ngày). MongoDB `ingestion_deliveries` mới là durable outbox authority.
- **Auth Rate Limiter:** Hiện giữ in-process (`auth.ts`, mặc định `AUTH_RATE_LIMIT_MAX=20` trong `AUTH_RATE_LIMIT_WINDOW_MS=60000`) cho mô hình 1 API replica; chỉ chuyển sang Redis-backed (`rate-limiter-flexible` kèm `insuranceLimiter` fallback in-memory) khi scale > 1 replica.
