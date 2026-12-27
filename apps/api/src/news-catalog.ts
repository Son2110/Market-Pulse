export interface NewsItem {
  id: string;
  title: string;
  sourceName: string;
  canonicalUrl: string;
  publishedAt: string;
  relatedSymbols: string[];
}

/**
 * Curated synthetic link-only news catalog for demos, CI, and portfolio preview.
 * Intentionally stores metadata only (no full-text body, summary, or excerpt).
 */
export const SYNTHETIC_NEWS_CATALOG: readonly NewsItem[] = [
  {
    id: "news-20261226-01",
    title: "Tổng hợp diễn biến VN-Index cuối tuần: thanh khoản phân hóa ở nhóm vốn hóa lớn",
    sourceName: "MarketPulse Fixture Wire",
    canonicalUrl: "https://marketpulse.invalid/news/vnindex-liquidity-summary-20261226",
    publishedAt: "2026-12-26T16:30:00+07:00",
    relatedSymbols: ["VNINDEX", "VCB", "FPT"],
  },
  {
    id: "news-20261226-02",
    title: "FPT công bố cập nhật định hướng đầu tư hạ tầng chuyển đổi số năm tới",
    sourceName: "Bản tin Doanh nghiệp Mẫu",
    canonicalUrl: "https://marketpulse.invalid/news/fpt-digital-infra-outlook-20261226",
    publishedAt: "2026-12-26T14:15:00+07:00",
    relatedSymbols: ["FPT"],
  },
  {
    id: "news-20261225-03",
    title: "Nhóm ngân hàng thương mại rà soát kế hoạch tăng trưởng tín dụng đầu năm",
    sourceName: "Tài chính Thị trường Mẫu",
    canonicalUrl: "https://marketpulse.invalid/news/banking-credit-plan-20261225",
    publishedAt: "2026-12-25T17:45:00+07:00",
    relatedSymbols: ["VCB", "VNINDEX"],
  },
  {
    id: "news-20261225-04",
    title: "HPG cập nhật tiến độ sản xuất thép cuộn cán nóng và thị trường xuất khẩu",
    sourceName: "Bản tin Doanh nghiệp Mẫu",
    canonicalUrl: "https://marketpulse.invalid/news/hpg-hrc-production-update-20261225",
    publishedAt: "2026-12-25T11:20:00+07:00",
    relatedSymbols: ["HPG"],
  },
  {
    id: "news-20261224-05",
    title: "SSI nhận định dòng tiền nội tiếp tục giữ vai trò chủ đạo trong rổ VN30",
    sourceName: "Diễn đàn Kinh tế Mẫu",
    canonicalUrl: "https://marketpulse.invalid/news/ssi-domestic-flow-vn30-20261224",
    publishedAt: "2026-12-24T15:50:00+07:00",
    relatedSymbols: ["SSI", "VNINDEX"],
  },
  {
    id: "news-20261224-06",
    title: "VNM mở rộng danh mục sản phẩm dinh dưỡng hướng tới thị trường nội địa",
    sourceName: "Bản tin Doanh nghiệp Mẫu",
    canonicalUrl: "https://marketpulse.invalid/news/vnm-nutrition-portfolio-20261224",
    publishedAt: "2026-12-24T10:05:00+07:00",
    relatedSymbols: ["VNM"],
  },
  {
    id: "news-20261223-07",
    title: "SHS công bố lịch hội nghị nhà đầu tư quý I và báo cáo tổng kết năm",
    sourceName: "Tài chính Thị trường Mẫu",
    canonicalUrl: "https://marketpulse.invalid/news/shs-investor-conference-20261223",
    publishedAt: "2026-12-23T16:10:00+07:00",
    relatedSymbols: ["SHS"],
  },
  {
    id: "news-20261223-08",
    title: "VCB hoàn tất nâng cấp hệ thống thanh toán số phục vụ khách hàng doanh nghiệp",
    sourceName: "Diễn đàn Kinh tế Mẫu",
    canonicalUrl: "https://marketpulse.invalid/news/vcb-digital-payment-upgrade-20261223",
    publishedAt: "2026-12-23T09:30:00+07:00",
    relatedSymbols: ["VCB"],
  },
  {
    id: "news-20261222-09",
    title: "Bối cảnh vĩ mô cuối năm: lãi suất liên ngân hàng ổn định quanh vùng tham chiếu",
    sourceName: "MarketPulse Fixture Wire",
    canonicalUrl: "https://marketpulse.invalid/news/macro-interbank-rate-20261222",
    publishedAt: "2026-12-22T14:00:00+07:00",
    relatedSymbols: ["VNINDEX", "SSI", "HPG"],
  },
];
