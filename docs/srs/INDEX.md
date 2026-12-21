# MarketPulse VN — Active Source of Truth Index

Tài liệu trong `docs/srs/` là **nguồn sự thật hiện hành (Active Source of Truth)** cho kiến trúc, yêu cầu sản phẩm, cơ sở dữ liệu, hợp đồng API và lộ trình kỹ thuật của MarketPulse VN. Các tài liệu lịch sử bên ngoài `docs/srs/` được giữ nguyên để đối chiếu bằng chứng và quyết định theo ngày.

## 1. Active SRS (`docs/srs/`)

| Tài liệu | Phạm vi |
|---|---|
| [Active PRD](PRD.md) | Phạm vi sản phẩm hiện hành (tu chỉnh 26/10/2026), bảng trạng thái FR-01–FR-18 thực tế, quy tắc trung thực dữ liệu và hủy bỏ P5. |
| [System Architecture](ARCHITECTURE.md) | Kiến trúc modular monolith, layout hiện tại vs mục tiêu Phase 1–4, ma trận lỗi A4 và tóm tắt ADR-001. |
| [Database Specification](DATABASE.md) | Đặc tả toàn bộ 13 collection MongoDB 8.0 (`_id`, index, validator, query bounds), vai trò Redis 7.4 và quyết định Phase 2. |
| [API Contracts](API_CONTRACTS.md) | Bảng endpoint chuẩn hóa (Health, Auth, Watchlists, Fixture, Observed, Gold, Internal Ingestion), header và mã lỗi. |
| [Active Roadmap](ROADMAP.md) | Lộ trình 4 pha nối tiếp (Phase 1 → Phase 4), 6 quyết định đã duyệt ngày 21/12/2026 và các cổng nghiệm thu mở. |

## 2. Operational Guides & Schemas

| Tài liệu | Nội dung |
|---|---|
| [Local Development](../LOCAL_DEVELOPMENT.md) | Khởi động Compose/host, biến môi trường, thu thập fixture/observed và lệnh kiểm tra cục bộ. |
| [Ingestion Contract & Recovery](../INGESTION.md) | Hợp đồng ingestion nội bộ, outbox/BullMQ worker reconciliation và thứ tự revision. |
| [Market-Data Contract](../DATA_CONTRACT.md) | Schema canonical v1/v2, ngữ nghĩa fixture, đơn vị, provenance và validator offline. |
| [Vnstock Adapter](../VNSTOCK_ADAPTER.md) | Adapter KBS cục bộ tùy chọn, giới hạn runtime, chẩn đoán EOD và ranh giới quyền nguồn. |
| [CI/CD & Docs Portal](../CI_CD.md) | Kiểm tra tài liệu, build/deploy Pages, lint, unit, Compose và integration CI. |

## 3. Historical Archives, Design Handoffs & Research

- **Core & Architecture Archives:** [Historical PRD](../PRD.md), [Historical Roadmap](../ROADMAP.md), [Historical System Architecture](../SYSTEM_ARCHITECTURE.md), [Gate 3 Review](../GATE_3_REVIEW.md), [Gate 5 Review](../GATE_5_REVIEW.md), [A4 Implementation Report](../A4_IMPLEMENTATION_REPORT.md), [Real-Data Core Audit](../REAL_DATA_CORE_AUDIT.md).
- **Page & Feature Handoffs:** [FR-01 Auth](../FR01_AUTH_DESIGN.md), [FR-02 Overview](../FR02_OVERVIEW_DESIGN.md), [FR-03 Search](../FR03_SEARCH_DESIGN.md), [FR-04 Detail](../FR04_DETAIL_DESIGN.md), [FR-06 Watchlist](../FR06_WATCHLIST_DESIGN.md).
- **Expansion & Source Research:** [P2 News Research Handoff](../P2_NEWS_RESEARCH_HANDOFF.md), [Gold Source Audit](../GOLD_SOURCE_AUDIT.md), [Gold Data Design P1](../GOLD_DATA_DESIGN_P1.md), [Provider Research](../PROVIDER_RESEARCH.md), [Product Expansion Research](../PRODUCT_EXPANSION_RESEARCH.md).

## 4. Immutable Original Brief

- [MarketPulse VN Project Documentation](../../MarketPulse_VN_Project_Documentation.md) — Bản đặc tả gốc tiếng Việt được bảo toàn nguyên vẹn.
