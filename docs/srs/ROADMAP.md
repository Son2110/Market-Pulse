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
| **Phase 1** *(hiện tại)* | Hợp nhất SRS vào `docs/srs/`, dọn liên kết & thông tin lỗi thời (2-symbol/FPT-only), bổ sung `packages/contracts` (JSON Schema + Ajv, 0 dep mới) và tổ chức `apps/api/src/modules/`. | `check_docs.py` & `build_docs.py` đạt; lint/typecheck/unit/integration không hồi quy. |
| **Phase 2** | 90-day TTL trên `ingestion_deliveries` + compact status trên candle; gộp `progress()` theo batch; bổ sung `GET /api/observed/assets/latest?symbols=…`; kiểm toán KBS `volume` & adjustment; thêm `Decimal128` projection nếu cần sort/filter DB. | Integration test MongoDB thật + kiểm chứng hiệu năng batch read & TTL. |
| **Phase 3** | Vận hành thu thập EOD có kiểm soát cho 30 mã VN30 + `VNINDEX` (rate limit, retry budget, báo cáo freshness/gap/last-success) và hoàn thiện độ phủ dữ liệu thật trong DB. | Đạt cổng kiểm toán nguồn/quyền KBS và bằng chứng E2E dữ liệu thật. |
| **Phase 4** | Chuyển SPA sang `react-router`, hỗ trợ `DEFAULT_MARKET_SOURCE=observed`, mở khóa hiển thị Volume/`change`/`change%` trung thực trên Search/Detail/Overview/Watchlist, và multi-stage Dockerfiles. | E2E Playwright desktop (`1440px`) + mobile (`320px`) và Compose production-like check. |

## 3. Các cổng bên ngoài còn mở (External Gates)

- **Quyền nguồn dữ liệu & phân phối lại (Upstream rights):** Cần xác minh quyền thu thập tự động hằng ngày, lưu trữ dài hạn và hiển thị công khai từ KBS/sở giao dịch.
- **Kích hoạt lịch chạy hằng ngày & nghiệm thu dữ liệu thật:** Chưa tự động hóa cron/scheduler cho tới khi hoàn tất Phase 2–3 và qua kiểm toán `volume` / `adjustmentBasis` / `sourceAsOf`.
- **Mở rộng sau core:** Tin tức (P2.2) và Vàng UI (P1) chỉ mở sau khi core VN30 + VN-Index đạt nghiệm thu dữ liệu thật.
