# MarketPulse VN — Active Product Requirements (PRD)

> **Tài liệu nguồn sự thật hiện hành.** Bản đặc tả gốc bất biến nằm tại [MarketPulse_VN_Project_Documentation.md](../../MarketPulse_VN_Project_Documentation.md); lịch sử tiến độ và các lát cắt trước đây được lưu tại [docs/PRD.md](../PRD.md).

## 1. Tu chỉnh phạm vi ngày 26/10/2026

- **Ưu tiên chiều sâu dữ liệu thị trường thật:** hoàn thiện luồng cốt lõi (Search → Detail → Market Overview → Watchlist) trên dữ liệu thật có nguồn và quyền phù hợp. Dữ liệu cuối ngày (EOD) hoặc trễ được chấp nhận nếu gắn nhãn minh bạch; không cam kết realtime.
- **Hủy bỏ vĩnh viễn P5 (AI/ML Price Forecast):** loại toàn bộ xác suất tăng/đi ngang/giảm, training, backtest, calibration, shadow forecast và phục vụ mô hình dự báo khỏi phạm vi sản phẩm. AI phân loại/tóm tắt không dự báo là phần tùy chọn hoãn, không chặn core, vàng hay tin tức.
- **Fixture chỉ phục vụ kiểm thử & demo kỹ thuật:** không dùng dữ liệu tổng hợp để nghiệm thu sản phẩm dữ liệu thật, không fallback âm thầm sang fixture trong luồng dữ liệu thật và không đổi nhãn fixture thành observed.

## 2. Trạng thái thực tế FR-01 – FR-18

| Mã | Yêu cầu | Trạng thái hiện tại | Phạm vi đã triển khai trong code | Phần chưa mở / hoãn |
|---|---|---|---|---|
| **FR-01** | Authentication | **Một phần** | Đăng ký, đăng nhập, đăng xuất (`/account`, `/api/auth/*`), scrypt + token hash SHA-256, session TTL MongoDB, rate limit in-process. | Quên/đặt lại mật khẩu, OAuth, quản lý thiết bị, rate limit đa replica. |
| **FR-02** | Market Overview | **Một phần** | `/market`: mặc định `fixture` (hoặc opt-in `DEFAULT_MARKET_SOURCE=observed`); biểu đồ SVG VN-Index; rổ VN30 từ 1 batch request `/api/observed/assets/latest` kèm **độ rộng rổ VN30**, **Top 5 biến động** (tăng/giảm/khối lượng) và **bảng snapshot sắp xếp đa cột** (có nhãn phạm vi rổ VN30 và cảnh báo lệch ngày quan sát). | Độ rộng toàn sàn HOSE/HNX/UPCOM, thanh khoản tổng toàn thị trường, realtime. |
| **FR-03** | Stock Search | **Một phần** | `/`: mặc định `fixture` (10 mã); hỗ trợ `?source=observed` tìm 33 cổ phiếu trong `symbol-registry-v1.json` + `OBSERVED_STOCK_REFERENCE_CATALOG` kèm cờ `hasData`, **xếp hạng khớp mã (`exact` → `prefix` → khác, ưu tiên `hasData: true`)**, **lọc sàn / `hasData`** và **tìm kiếm gần đây** (`localStorage`, tối đa 5/nguồn). | Độ phủ toàn thị trường ngoài registry 33 mã. |
| **FR-04** | Stock Detail | **Một phần** | `/stocks/:symbol`: mặc định `fixture`; hỗ trợ `?source=observed&window=latest` cho mọi cổ phiếu thuộc registry (OHLC chuỗi thập phân, **Volume (`shares`) và `change`/`change%` ngày** tính chính xác bằng `BigInt` sau kiểm toán KBS 26/12/2026, biểu đồ SVG, `ObservedCollectionStatus`). | Intraday, chỉ báo kỹ thuật, fundamentals, tách khối lượng khớp lệnh/thỏa thuận. |
| **FR-05** | Market Heatmap | **Hoãn** | Chưa triển khai. | Toàn bộ heatmap theo sàn/ngành/vốn hóa. |
| **FR-06** | Watchlist | **Một phần** | `/watchlists`: 1 danh sách/user, tối đa 10 mã (chấp nhận 10 fixture ∪ 33 registry equities), hỗ trợ `?source=observed` đọc batch `GET /api/observed/assets/latest`, hiển thị Volume (`shares`), `change`/`change%` ngày, **tóm tắt nhanh danh sách** (có dữ liệu, tăng/giảm/đứng giá, lệch ngày) và **sắp xếp client-side** (`Thứ tự lưu`, `Thay đổi %` exact `BigInt`, `Khối lượng`). | Nhiều danh sách, tài sản ngoài cổ phiếu, sparklines, alerts. |
| **FR-07** | Market News | **Một phần (Link-only)** | `/news` & `GET /api/news`: danh mục tin tức thời sự tổng hợp **link-only** (`title`, `sourceName`, `canonicalUrl` HTTPS, `publishedAt`, `relatedSymbols`; tuyệt đối không lưu `body`/toàn văn), lọc theo mã/nguồn/từ khóa không dấu. | Thu thập RSS thật opt-in / cấp phép báo chí (P2.2). |
| **FR-08** | AI News Analysis | **Hoãn** | Chưa triển khai; không phụ thuộc core. | Phân loại/tóm tắt không dự báo. |
| **FR-09–11** | Events & Impact | **Hoãn** | Chưa triển khai (mở sau core nếu qua cổng dữ liệu). | Timeline sự kiện, chi tiết và phân tích tương quan sự kiện. |
| **FR-12–16** | Explorer / Alerts / Portfolio / Compare | **Hoãn** | Chưa triển khai. | Correlation, anomaly, smart alerts, portfolio simulator, compare assets. |
| **FR-17** | Data Source Mgmt | **Hoãn** | Chỉ có cấu hình/log cục bộ. | UI quản trị nguồn, quota, rate-limit dashboard. |
| **FR-18** | Data Ingestion | **Một phần** | Foundation hoàn chỉnh (`POST/GET /internal/ingestion/deliveries`, BullMQ outbox/worker, `ObservedStore`, `GoldStore` API-only, CLI thủ công `eod_cli.py`). | Lịch chạy tự động hằng ngày, quyền nguồn/phân phối lại, UI giám sát. |

*Ghi chú Vàng (P1.2–P1.4, PR 6A):* Đã có schema, ingestion, 2 API đọc synthetic (`GET /api/gold/quotes/latest`, `/history`, tắt mặc định `GOLD_READS_ENABLED=false`) và giao diện `/gold` (gắn nhãn `SYNTHETIC FIXTURE — NOT MARKET DATA`, đổi đơn vị `vnd_per_tael`/`vnd_per_chi`, lịch sử 32 ngày, xử lý trạng thái tắt `404`). Collector vàng thật (P1.3B) vẫn đóng do cổng quyền nguồn.

## 3. Quy tắc trung thực dữ liệu (Bắt buộc)

1. Mọi màn hình/API thị trường phải hiển thị rõ **nguồn/provider**, **tiền tệ/đơn vị**, **múi giờ `Asia/Ho_Chi_Minh` (UTC+7)**, **`sourceAsOf`** (hoặc `null` nếu nguồn không cung cấp), **`collectedAt`** (không thay thế cho `sourceAsOf`), **độ mới (`freshness`)** và **độ phủ (`completeness`)**.
2. Ngày thiếu dữ liệu phải giữ nguyên khoảng trống, không nội suy hoặc suy đoán lịch phiên (`sessionCalendar: "unverified"` khi chưa xác minh).
3. Không tính biến động giá / lợi nhuận khi `adjustmentBasis` là `"unknown"` hoặc `"not_applicable"`.
4. Không diễn giải tương quan/biến động theo thời điểm thành quan hệ nhân quả và không đưa ra lời khuyên đầu tư.
