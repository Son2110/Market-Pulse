import { Link } from "react-router";
import { overviewHref } from "./observed-market-overview.js";
import { searchRootHref } from "./stock-search.js";
import { watchlistHref } from "./watchlist-session.js";
import { DEFAULT_MARKET_SOURCE } from "./market-source.js";

const defaultAccountHref = DEFAULT_MARKET_SOURCE === "observed" ? "/account?source=observed" : "/account";

export default function SiteHeader({
  active,
  marketHref = overviewHref(DEFAULT_MARKET_SOURCE),
  searchHref = searchRootHref(DEFAULT_MARKET_SOURCE),
  watchlistHref: wlHref = watchlistHref(DEFAULT_MARKET_SOURCE),
  accountHref = defaultAccountHref,
}: {
  active?: "market" | "search" | "account" | "watchlists" | "gold" | "news";
  marketHref?: string;
  searchHref?: string;
  watchlistHref?: string;
  accountHref?: string;
}) {
  return <header className="site-header"><div className="header-inner">
    <Link className="brand brand-link" to={searchHref}><span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M3 12h4l2-5 4 11 2-6h6" /></svg></span><span>MarketPulse <strong>VN</strong></span></Link>
    <nav className="site-nav" aria-label="Điều hướng chính"><Link to={marketHref} aria-current={active === "market" ? "page" : undefined}>Tổng quan</Link><Link to={searchHref} aria-current={active === "search" ? "page" : undefined}>Tra cứu cổ phiếu</Link><Link to="/news" aria-current={active === "news" ? "page" : undefined}>Tin tức</Link><Link to="/gold" aria-current={active === "gold" ? "page" : undefined}>Giá vàng</Link><Link to={wlHref} aria-current={active === "watchlists" ? "page" : undefined}>Theo dõi</Link><Link to={accountHref} aria-current={active === "account" ? "page" : undefined}>Tài khoản</Link></nav>
    <span className="demo-badge"><span aria-hidden="true">●</span> Bản demo</span>
  </div></header>;
}
