import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import SiteHeader from "./SiteHeader.js";
import { DEFAULT_MARKET_SOURCE } from "./market-source.js";
import { detailHref } from "./observed-detail.js";
import { overviewHref } from "./observed-market-overview.js";
import { fetchNews, newsErrorMessage, type NewsResponse } from "./news.js";
import "./news.css";

type LoadState =
  | { status: "loading" }
  | { status: "loaded"; response: NewsResponse }
  | { status: "error"; message: string };

const SYMBOL_FILTERS = ["", "VNINDEX", "FPT", "VCB", "HPG", "SSI", "VNM", "SHS"] as const;

const formatPublishedAt = (value: string) =>
  new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    dateStyle: "short",
    timeStyle: "short",
    hour12: false,
  }).format(new Date(value));

const urlHost = (value: string) => {
  try {
    return new URL(value).hostname;
  } catch {
    return value;
  }
};

export default function NewsPage() {
  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [symbol, setSymbol] = useState<string>("");
  const [source, setSource] = useState<string>("");
  const [attempt, setAttempt] = useState(0);
  const [knownSources, setKnownSources] = useState<string[]>([]);
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    document.title = "Tin tức thời sự (link-only) | MarketPulse VN";
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    void fetchNews(
      {
        symbol: symbol || undefined,
        source: source || undefined,
        q: q || undefined,
      },
      controller.signal,
    ).then(response => {
      if (controller.signal.aborted) return;
      setKnownSources(response.metadata.sources);
      setState({ status: "loaded", response });
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setState({ status: "error", message: newsErrorMessage(error) });
    });
    return () => controller.abort();
  }, [symbol, source, q, attempt]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQ(draftQ.trim());
  }

  function resetFilters() {
    setDraftQ("");
    setQ("");
    setSymbol("");
    setSource("");
  }

  const hasFilters = Boolean(q || symbol || source);

  return <>
    <a className="skip-link" href="#main">Đến nội dung tin tức</a>
    <SiteHeader active="news" />
    <main id="main" className="page news-page">
      <section className="news-hero" aria-labelledby="news-heading">
        <p className="eyebrow">Thời sự thị trường</p>
        <h1 id="news-heading">Tin tức tài chính (link-only)</h1>
        <p className="intro">Tổng hợp tiêu đề theo mã cổ phiếu và chỉ số để theo dõi thời sự; mỗi mục dẫn thẳng về bài gốc, không lưu hay hiển thị toàn văn.</p>
      </section>

      <div className="demo-notice" role="note">
        <span aria-hidden="true">ⓘ</span>
        <div>
          <strong>SYNTHETIC FIXTURE — NOT MARKET DATA</strong>
          <p>Chỉ hiển thị tiêu đề, nguồn và liên kết mở bài gốc (<code>linkOnly: true</code>); không lưu toàn văn, không khẳng định quan hệ nhân quả với biến động giá và không phải lời khuyên đầu tư. Múi giờ: <code>Asia/Ho_Chi_Minh</code> (UTC+7).</p>
        </div>
      </div>

      <section className="detail-card news-controls-card" aria-label="Tìm và lọc tin tức">
        <form className="news-search-form" onSubmit={submitSearch} noValidate>
          <label htmlFor="news-query">Tìm theo tiêu đề tin tức</label>
          <div className="search-controls">
            <input
              id="news-query"
              type="search"
              value={draftQ}
              onChange={event => setDraftQ(event.target.value)}
              placeholder="Ví dụ: VN-Index, FPT, tín dụng, thép"
              autoComplete="off"
            />
            <button type="submit" className="primary-button">Tìm tin</button>
          </div>
        </form>

        <div className="news-filter-row">
          <div className="filter-group" role="group" aria-label="Lọc tin theo mã">
            {SYMBOL_FILTERS.map(item => (
              <button
                key={item || "ALL"}
                type="button"
                className="secondary-button"
                aria-pressed={symbol === item}
                onClick={() => setSymbol(item)}
              >
                {item || "Tất cả mã"}
              </button>
            ))}
          </div>
          {knownSources.length > 0 && (
            <div className="filter-group" role="group" aria-label="Lọc tin theo nguồn">
              <button
                type="button"
                className="secondary-button"
                aria-pressed={source === ""}
                onClick={() => setSource("")}
              >
                Tất cả nguồn
              </button>
              {knownSources.map(item => (
                <button
                  key={item}
                  type="button"
                  className="secondary-button"
                  aria-pressed={source === item}
                  onClick={() => setSource(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="detail-card news-results" aria-labelledby="news-list-heading" aria-busy={state.status === "loading"}>
        <div className="detail-section-heading">
          <h2 id="news-list-heading">Danh sách tiêu đề</h2>
          {state.status === "loaded" && (
            <span className="observation-count">{state.response.metadata.count}/{state.response.metadata.total} tin</span>
          )}
        </div>

        {state.status === "loading" && <p className="state-panel" role="status">Đang tải danh sách tin tức…</p>}
        {state.status === "error" && (
          <div className="state-panel error-panel" role="alert">
            <h3>Chưa thể tải tin tức</h3>
            <p>{state.message}</p>
            <button type="button" className="secondary-button" onClick={() => setAttempt(value => value + 1)}>Thử lại</button>
          </div>
        )}
        {state.status === "loaded" && state.response.data.length === 0 && (
          <div className="state-panel" role="status">
            <h3>Chưa tìm thấy tin khớp bộ lọc</h3>
            <p className="small muted">Thử đổi từ khóa, mã cổ phiếu hoặc nguồn tin.</p>
            {hasFilters && (
              <button type="button" className="secondary-button" onClick={resetFilters}>Xóa bộ lọc</button>
            )}
          </div>
        )}
        {state.status === "loaded" && state.response.data.length > 0 && (
          <ul className="news-list">
            {state.response.data.map(item => (
              <li key={item.id} className="news-item">
                <a className="news-title-link" href={item.canonicalUrl} target="_blank" rel="noopener noreferrer">
                  {item.title}
                  <span aria-hidden="true"> ↗</span>
                  <span className="sr-only"> (mở bài gốc trong tab mới)</span>
                </a>
                <div className="news-meta small muted">
                  <span>{item.sourceName} ({urlHost(item.canonicalUrl)})</span>
                  <span>{formatPublishedAt(item.publishedAt)} (UTC+7)</span>
                </div>
                {item.relatedSymbols.length > 0 && (
                  <div className="news-symbols" role="group" aria-label="Mã liên quan">
                    {item.relatedSymbols.map(sym => (
                      <Link
                        key={sym}
                        className="news-symbol-pill"
                        to={sym === "VNINDEX" ? overviewHref(DEFAULT_MARKET_SOURCE) : detailHref(sym, DEFAULT_MARKET_SOURCE, null)}
                      >
                        {sym}
                      </Link>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
    <footer className="site-footer"><div><span className="footer-brand">MarketPulse VN</span><p>Thông tin chỉ phục vụ minh họa và nghiên cứu, không phải lời khuyên đầu tư.</p></div></footer>
  </>;
}
