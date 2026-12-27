import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Route, Routes, useLocation, useNavigate } from "react-router";
import Watchlists from "./Watchlists.js";
import { DEFAULT_MARKET_SOURCE } from "./market-source.js";
import {
  assetExchange,
  availableExchanges,
  clearRecentSearches,
  errorMessage,
  fetchSearch,
  filterSearchResults,
  queryError,
  readRecentSearches,
  recordRecentSearch,
  searchHref,
  searchRootHref,
  searchSource,
  type SearchExchangeFilter,
  type SearchResponse,
  type SearchResult,
  type SearchSource,
} from "./stock-search.js";
import { detailHref } from "./observed-detail.js";
import { overviewHref } from "./observed-market-overview.js";
import { watchlistHref } from "./watchlist-session.js";
import StockDetail from "./StockDetail.js";
import { stockRoute } from "./stock-detail.js";
import MarketOverview from "./MarketOverview.js";
import SiteHeader from "./SiteHeader.js";
import Account from "./Account.js";
import GoldQuotes from "./GoldQuotes.js";
import NewsPage from "./NewsPage.js";
import "./styles.css";

type SearchState =
  | { status: "initial" }
  | { status: "loading"; query: string }
  | { status: "results"; query: string; response: SearchResponse }
  | { status: "empty"; query: string }
  | { status: "error"; query: string; message: string; retry: boolean };

function SearchIcon() {
  return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></svg>;
}

function CompanyReference({ company, response }: { company: SearchResult; response: SearchResponse }) {
  const location = useLocation();
  const observed = response.meta.scope === "stored observed equities";
  const query = new URLSearchParams(location.search).get("q") ?? company.asset.symbol;
  const exchange = assetExchange(company.asset);
  return <aside className="company-panel" aria-labelledby="company-heading">
    <span className="symbol-tag">{company.asset.symbol}</span>
    <h2 id="company-heading">{company.companyName}</h2>
    <p className="muted">Cổ phiếu · {exchange}{observed && company.hasData !== undefined ? (company.hasData ? " · Đã có dữ liệu lưu" : " · Chưa thu thập dữ liệu") : ""}</p>
    <Link className="detail-link" to={observed ? detailHref(company.asset.symbol, "observed", query, undefined, "observed") : detailHref(company.asset.symbol, "fixture", query)}>Xem chi tiết & biểu đồ ngày →</Link>
    <div className="panel-section">
      <h3>Thông tin tham chiếu</h3>
      <dl>
        <div><dt>Mã cổ phiếu</dt><dd>{company.asset.symbol}</dd></div>
        <div><dt>Sàn</dt><dd>{exchange}</dd></div>
        {observed && company.hasData !== undefined && <div><dt>Trạng thái dữ liệu lưu</dt><dd>{company.hasData ? "Đã có dữ liệu lưu" : "Chưa thu thập dữ liệu"}</dd></div>}
        <div><dt>Tiền tệ / đơn vị</dt><dd>{company.asset.currency === company.asset.unit ? company.asset.currency : `${company.asset.currency} / ${company.asset.unit}`}</dd></div>
        <div><dt>Múi giờ</dt><dd>{company.asset.timezone === "Asia/Ho_Chi_Minh" ? "Việt Nam (UTC+7)" : company.asset.timezone}</dd></div>
        <div><dt>Ngày rà soát nguồn</dt><dd>{company.reference.reviewedOn.split("-").reverse().join("/")}</dd></div>
      </dl>
      <p className="small muted">Ngày rà soát nguồn tham khảo, không phải thời điểm dữ liệu thị trường.</p>
    </div>
    <div className="panel-section">
      <h3>Nguồn tham khảo công bố</h3>
      <ul className="source-list">{company.reference.officialSources.map((url, index) =>
        <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">Nguồn {index + 1} · {new URL(url).hostname}<span aria-hidden="true"> ↗</span><span className="sr-only"> (mở trong tab mới)</span></a></li>)}</ul>
    </div>
    <div className="reference-note">
      <p>{observed ? "Danh mục cổ phiếu observed · KBS" : "Dữ liệu minh họa — không phải dữ liệu thị trường"}</p>
      <p className="small">{observed ? "Nguồn danh mục" : "Nguồn demo"}: {response.meta.provider === "marketpulse-fixture" ? "MarketPulse VN (dữ liệu minh họa)" : response.meta.provider}. Độ mới chưa xác định; chưa có thời điểm quan sát thị trường.</p>
      {observed && <p className="small">{company.hasData === false ? "Mã và đơn vị lấy từ hồ sơ chuẩn trong danh mục registry vì tài sản chưa được thu thập." : "Mã và đơn vị đọc từ tài sản đã lưu."} Tên doanh nghiệp, bí danh và liên kết là tham chiếu do dự án tuyển chọn, không phải thông tin doanh nghiệp do KBS cung cấp. Chưa có thời điểm thu thập riêng cho tài sản; kết quả không xác nhận có giá hoặc lịch sử trong khoảng ngày nào.</p>}
      <p className="small">Thông tin tham khảo không xác nhận tình trạng đăng ký hiện tại của doanh nghiệp.</p>
    </div>
  </aside>;
}

function SearchPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const source = searchSource(location.search);
  const committedQuery = new URLSearchParams(location.search).get("q") ?? "";
  const observed = source === "observed";
  const [draft, setDraft] = useState(() => new URLSearchParams(location.search).get("q") ?? "");
  const [state, setState] = useState<SearchState>({ status: "initial" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [exchangeFilter, setExchangeFilter] = useState<SearchExchangeFilter>("ALL");
  const [storedOnly, setStoredOnly] = useState(false);
  const [recent, setRecent] = useState<string[]>(() => (source ? readRecentSearches(source) : []));
  const requestId = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const skipNextSearch = useRef<string | null>(null);
  const currentSearchRef = useRef(location.search);
  currentSearchRef.current = location.search;

  useEffect(() => {
    setRecent(source ? readRecentSearches(source) : []);
  }, [source]);

  const search = useCallback(async (query: string, activeSource: SearchSource | null, updateUrl = true) => {
    const id = ++requestId.current;
    controller.current?.abort();
    setSelectedId(null);
    setExchangeFilter("ALL");
    setStoredOnly(false);
    if (activeSource === null) {
      setState({ status: "error", query, message: "Nguồn tìm kiếm chưa hợp lệ. Chọn một nguồn bên dưới.", retry: false });
      input.current?.focus();
      return;
    }
    const invalid = queryError(query);
    if (invalid) {
      setState({ status: "error", query, message: invalid, retry: false });
      input.current?.focus();
      return;
    }
    const next = new AbortController();
    if (updateUrl) {
      const target = searchHref(query, activeSource);
      const nextSearch = target.slice(target.indexOf("?"));
      if (nextSearch !== currentSearchRef.current) {
        skipNextSearch.current = nextSearch;
        void navigate(target, { replace: true });
      }
    }
    controller.current = next;
    setState({ status: "loading", query });
    try {
      const response = await fetchSearch(query, next.signal, fetch, 10_000, activeSource);
      if (id !== requestId.current || next.signal.aborted) return;
      setRecent(recordRecentSearch(activeSource, query));
      if (response.data.length === 0) setState({ status: "empty", query });
      else {
        setState({ status: "results", query, response });
        setSelectedId(response.data[0].asset.assetId);
      }
    } catch (error) {
      if (id !== requestId.current || next.signal.aborted) return;
      setState({ status: "error", query, message: errorMessage(error), retry: true });
    }
  }, [navigate]);

  // Abort in-flight requests only on unmount so a submit-triggered replace doesn't cancel itself.
  useEffect(() => () => {
    requestId.current += 1;
    controller.current?.abort();
  }, []);

  useEffect(() => {
    if (skipNextSearch.current === location.search) {
      skipNextSearch.current = null;
      return;
    }
    skipNextSearch.current = null;
    const params = new URLSearchParams(location.search);
    const query = params.get("q");
    setDraft(query ?? "");
    if (source === null) {
      requestId.current += 1;
      controller.current?.abort();
      setSelectedId(null);
      setState({ status: "error", query: query ?? "", message: "Nguồn tìm kiếm chưa hợp lệ. Chọn một nguồn bên dưới.", retry: false });
    } else if (query !== null) {
      void search(query, source, false);
    } else {
      requestId.current += 1;
      controller.current?.abort();
      setSelectedId(null);
      setState({ status: "initial" });
    }
  }, [location.search, source, search]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search(draft, source);
  }

  const allResults = state.status === "results" ? state.response.data : [];
  const exchanges = availableExchanges(allResults);
  const storedCount = allResults.filter(item => item.hasData === true).length;
  const filteredResults = filterSearchResults(allResults, { exchange: exchangeFilter, storedOnly: observed && storedOnly });
  const hasFilters = exchanges.length > 1 || (observed && allResults.length > 0);
  const selected = state.status === "results"
    ? (filteredResults.find((item) => item.asset.assetId === selectedId) ?? filteredResults[0])
    : undefined;
  const statusText = state.status === "initial" ? "Nhập mã hoặc tên doanh nghiệp để bắt đầu."
    : state.status === "loading" ? `Đang tìm “${state.query}”…`
      : state.status === "results" ? (filteredResults.length === allResults.length
        ? `Tìm thấy ${allResults.length} doanh nghiệp cho “${state.query}”.`
        : `Đang hiển thị ${filteredResults.length}/${allResults.length} doanh nghiệp cho “${state.query}”.`)
        : state.status === "empty" ? `Không tìm thấy doanh nghiệp cho “${state.query}”.`
          : state.message;

  return <>
    <a className="skip-link" href="#main">Đến nội dung tìm kiếm</a>
    <SiteHeader active="search" marketHref={observed ? overviewHref("observed") : overviewHref("fixture")} searchHref={observed ? (committedQuery ? searchHref(committedQuery, "observed") : searchRootHref("observed")) : searchRootHref("fixture")} watchlistHref={observed ? watchlistHref("observed") : watchlistHref("fixture")} accountHref={observed ? "/account?source=observed" : DEFAULT_MARKET_SOURCE === "observed" ? "/account?source=fixture" : "/account"} />
    <main id="main" className="page">
      <section className="search-hero" aria-labelledby="page-heading">
        <p className="eyebrow">Tra cứu doanh nghiệp</p>
        <h1 id="page-heading">Tìm doanh nghiệp bạn quan tâm</h1>
        <p className="intro">{observed ? "Tra cứu cổ phiếu trong danh mục tham chiếu observed và kiểm tra trạng thái dữ liệu đã lưu từ luồng KBS; danh mục tra cứu không đồng nghĩa toàn bộ mã đã thu thập dữ liệu hoặc có lịch sử giá." : "Tra cứu mã cổ phiếu hoặc tên công ty trong danh mục 10 mã demo."}</p>
        <nav className="observed-source-tabs" aria-label="Nguồn tìm kiếm">
          <Link to={committedQuery ? searchHref(committedQuery, "fixture") : searchRootHref("fixture")} aria-current={source === "fixture" ? "page" : undefined}>Dữ liệu minh họa</Link>
          <Link to={committedQuery ? searchHref(committedQuery, "observed") : searchRootHref("observed")} aria-current={observed ? "page" : undefined}>Danh mục đã lưu · KBS</Link>
        </nav>
        <form onSubmit={submit} className="search-form" noValidate>
          <label htmlFor="stock-query">Mã cổ phiếu hoặc tên doanh nghiệp</label>
          <div className="search-controls"><div className="input-wrap"><SearchIcon /><input ref={input} id="stock-query" name="q" type="search" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ví dụ: FPT, Vietcombank, Hòa Phát" aria-describedby="query-help search-status" aria-invalid={state.status === "error" && !state.retry} autoComplete="off" /></div><button className="primary-button" type="submit"><SearchIcon />Tìm kiếm</button></div>
          <p id="query-help" className="small muted">Tìm theo mã hoặc tên, có dấu hoặc không dấu. Tối đa 100 ký tự.</p>
        </form>
        <div className="examples"><span>Thử tìm</span>{["FPT", "Vietcombank", "Hòa Phát"].map((query) => <button key={query} type="button" onClick={() => { setDraft(query); void search(query, source); }}>{query}</button>)}</div>
        {source && recent.length > 0 && (
          <div className="recent-searches" role="group" aria-label="Tìm kiếm gần đây">
            <span className="small muted">Gần đây</span>
            {recent.map((item) => (
              <button key={item} type="button" className="recent-chip" aria-label={`Tìm lại ${item}`} onClick={() => { setDraft(item); void search(item, source); }}>{item}</button>
            ))}
            <button type="button" className="recent-clear" onClick={() => setRecent(clearRecentSearches(source))}>Xóa lịch sử</button>
          </div>
        )}
      </section>

      <div className="workspace">
        <section className="results-section" aria-labelledby="results-heading" aria-busy={state.status === "loading"}>
          <div className="results-heading"><h2 id="results-heading">{state.status === "results" ? <>Kết quả cho <span>“{state.query}”</span></> : "Kết quả tìm kiếm"}</h2>{state.status === "results" && <span className="small muted">{filteredResults.length === allResults.length ? `${allResults.length} doanh nghiệp` : `${filteredResults.length}/${allResults.length} doanh nghiệp`}</span>}</div>
          <p id="search-status" className="sr-only" role="status" aria-live="polite" aria-atomic="true">{statusText}</p>
          {state.status === "results" ? <>
            {hasFilters && (
              <div className="search-filters">
                {exchanges.length > 1 && (
                  <div className="filter-group" role="group" aria-label="Lọc theo sàn">
                    <button type="button" className="secondary-button" aria-pressed={exchangeFilter === "ALL"} onClick={() => setExchangeFilter("ALL")}>Tất cả sàn</button>
                    {exchanges.map((ex) => (
                      <button key={ex} type="button" className="secondary-button" aria-pressed={exchangeFilter === ex} onClick={() => setExchangeFilter(ex)}>{ex}</button>
                    ))}
                  </div>
                )}
                {observed && (
                  <div className="filter-group" role="group" aria-label="Lọc theo trạng thái dữ liệu">
                    <button type="button" className="secondary-button" aria-pressed={!storedOnly} onClick={() => setStoredOnly(false)}>Tất cả ({allResults.length})</button>
                    <button type="button" className="secondary-button" aria-pressed={storedOnly} onClick={() => setStoredOnly(true)}>Đã có dữ liệu lưu ({storedCount})</button>
                  </div>
                )}
              </div>
            )}
            {filteredResults.length === 0 ? (
              <div className="state-panel" role="status">
                <h3>Không có mã khớp bộ lọc hiện tại</h3>
                <p className="small muted">Vẫn còn {allResults.length} kết quả cho “{state.query}”.</p>
                <button type="button" className="secondary-button" onClick={() => { setExchangeFilter("ALL"); setStoredOnly(false); }}>Xóa bộ lọc</button>
              </div>
            ) : (
              <ul className="result-list">{filteredResults.map((company) => {
                const isSelected = company.asset.assetId === selected?.asset.assetId;
                const exchange = assetExchange(company.asset);
                const dataBadge = observed && company.hasData !== undefined ? (company.hasData ? " · Đã có dữ liệu lưu" : " · Chưa thu thập dữ liệu") : "";
                return <li key={company.asset.assetId}><button className={`result-card${isSelected ? " selected" : ""}`} type="button" aria-pressed={isSelected} aria-label={`Xem thông tin ${company.asset.symbol} — ${company.companyName}`} onClick={() => setSelectedId(company.asset.assetId)}>
                  <span className="result-symbol">{company.asset.symbol}</span><span className="result-info"><span className="company-name">{company.companyName}</span><span className="small muted">{exchange} · Cổ phiếu{dataBadge}</span></span><span className="result-action">{isSelected ? "Đang xem" : "Xem thông tin"}<span aria-hidden="true">{isSelected ? " ✓" : " →"}</span></span>
                </button></li>;
              })}</ul>
            )}
            <p className="scope-note">{observed ? "Danh mục tham chiếu gồm các cổ phiếu đã đăng ký trong registry; mỗi kết quả ghi rõ đã có dữ liệu lưu hay chưa thu thập dữ liệu. Chi tiết tìm khoảng 30 ngày lịch kết thúc ở ngày có quan sát đã lưu lớn nhất; không xác nhận giá hiện tại hoặc độ mới." : "Chỉ 10 mã trong danh mục demo. Chọn doanh nghiệp rồi mở chi tiết & biểu đồ ngày."}</p>
          </> : <div className={`state-panel ${state.status === "error" ? "error-panel" : ""}`}>
            <span className={`state-icon ${state.status === "loading" ? "loading-icon" : ""}`} aria-hidden="true"><SearchIcon /></span>
            <h3>{state.status === "initial" ? "Bắt đầu với một doanh nghiệp" : state.status === "loading" ? "Đang tìm doanh nghiệp…" : state.status === "empty" ? "Chưa tìm thấy kết quả" : "Chưa thể tìm kiếm"}</h3>
            <p>{statusText}</p>
            {state.status === "empty" && <p className="small muted">{observed ? "Chưa có cổ phiếu khớp truy vấn trong danh mục tham chiếu observed. Không tìm sang dữ liệu minh họa." : "Thử mã cổ phiếu hoặc tên khác. Danh mục demo chỉ gồm 10 mã."}</p>}
            {state.status === "error" && state.retry && <button type="button" className="secondary-button" onClick={() => void search(state.query, source)}>Thử lại</button>}
          </div>}
        </section>
        {selected && state.status === "results" ? <CompanyReference company={selected} response={state.response} /> : <aside className="company-panel company-placeholder"><span className="placeholder-symbol" aria-hidden="true">↗</span><h2>Thông tin doanh nghiệp</h2><p className="muted">{state.status === "loading" ? "Thông tin sẽ xuất hiện khi tìm kiếm hoàn tất." : "Tìm và chọn một doanh nghiệp để xem mã, sàn và nguồn tham khảo tại đây."}</p></aside>}
      </div>
      <div className="demo-notice"><span aria-hidden="true">ⓘ</span><div><strong>{observed ? "Danh mục cổ phiếu observed · KBS · Trạng thái dữ liệu theo từng mã" : "Dữ liệu minh họa — không phải dữ liệu thị trường"}</strong><p>{observed ? "VND · Việt Nam (UTC+7). Danh mục tra cứu không đồng nghĩa độ phủ dữ liệu đã thu thập; thời điểm nguồn, thời điểm thu thập riêng của tài sản và độ mới chưa xác định. Tên/bí danh là tham chiếu tuyển chọn. Không có giá trên trang này." : "Thông tin dùng cho bản demo và nghiên cứu. Chưa có giá thị trường trên trang này."}</p></div></div>
    </main>
    <footer className="site-footer"><div><span className="footer-brand">MarketPulse VN</span><p>Thông tin chỉ phục vụ minh họa và nghiên cứu, không phải lời khuyên đầu tư.</p></div></footer>
  </>;
}

function AccountRoute() {
  const location = useLocation();
  return <Account source={searchSource(location.search) ?? DEFAULT_MARKET_SOURCE} />;
}

function StockRoutePage() {
  const location = useLocation();
  const route = stockRoute(location.pathname);
  return route.kind === "search" ? <SearchPage /> : <StockDetail symbol={route.kind === "detail" ? route.symbol : null} />;
}

export default function App() {
  return <Routes>
    <Route path="/" element={<SearchPage />} />
    <Route path="/market" element={<MarketOverview />} />
    <Route path="/market/" element={<MarketOverview />} />
    <Route path="/gold" element={<GoldQuotes />} />
    <Route path="/gold/" element={<GoldQuotes />} />
    <Route path="/news" element={<NewsPage />} />
    <Route path="/news/" element={<NewsPage />} />
    <Route path="/watchlists" element={<Watchlists />} />
    <Route path="/watchlists/" element={<Watchlists />} />
    <Route path="/account" element={<AccountRoute />} />
    <Route path="/account/" element={<AccountRoute />} />
    <Route path="/stocks/:symbol" element={<StockRoutePage />} />
    <Route path="/stocks/:symbol/" element={<StockRoutePage />} />
    <Route path="*" element={<StockDetail symbol={null} />} />
  </Routes>;
}
