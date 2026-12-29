import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import { AccountSession } from "./auth-session.js";
import { DEFAULT_MARKET_SOURCE } from "./market-source.js";
import { detailHref, formatObservedVolume, observedCloseChange, type ObservedCandle } from "./observed-detail.js";
import { overviewHref } from "./observed-market-overview.js";
import { searchRootHref } from "./stock-search.js";
import { equityProfile } from "./symbol-registry.js";
import {
  WatchlistSession,
  sortWatchlistSymbols,
  watchlistHref,
  watchlistMode,
  watchlistObservedSummary,
  type WatchlistSortKey,
} from "./watchlist-session.js";
import { watchlistName, type WatchlistMutation } from "./watchlist-api.js";
import { closingSummary, type HistoryResponse } from "./stock-detail.js";
import SiteHeader from "./SiteHeader.js";
import RealtimeWatchlistPanel from "./RealtimeWatchlistPanel.js";

export function isWatchlistsRoute(pathname: string): boolean { return pathname === "/watchlists" || pathname === "/watchlists/"; }
const number = (value: number) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(value);
const time = (value: string) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "medium", hour12: false }).format(new Date(value));
function WatchlistSourceLinks({ selected }: { selected?: "fixture" | "observed" }) {
  return <nav className="observed-source-tabs" aria-label="Nguồn dữ liệu theo dõi">
    <Link to={watchlistHref("fixture")} aria-current={selected === "fixture" ? "page" : undefined}>Dữ liệu minh họa</Link>
    <Link to={watchlistHref("observed")} aria-current={selected === "observed" ? "page" : undefined}>Dữ liệu đã lưu · KBS</Link>
  </nav>;
}
function MarketCells({ response }: { response: HistoryResponse }) {
  const { latest, previous, change, changePercent } = closingSummary(response.data.candles);
  if (!latest) return <td colSpan={3} className="wl-no-data">Chưa có quan sát giá. Không có giá hoặc thay đổi để hiển thị.</td>;
  const basis = latest.adjustmentBasis === "unadjusted" ? "Chưa điều chỉnh" : latest.adjustmentBasis === "split_adjusted" ? "Điều chỉnh chia tách" : "Điều chỉnh tổng lợi nhuận";
  return <><td data-label="Đóng cửa mới nhất"><strong>{number(latest.close)} VND</strong><span className="small muted">Quan sát: {latest.tradingDate}</span></td>
    <td data-label="Thay đổi"><strong className={change !== null && change < 0 ? "wl-down" : "wl-change"}>{change === null ? "Chưa đủ quan sát" : `${change > 0 ? "+" : ""}${number(change)} VND (${changePercent! > 0 ? "+" : ""}${number(changePercent!)}%)`}</strong><span className="small muted">{previous ? `So với quan sát ${previous.tradingDate}` : "Cần ít nhất hai quan sát có sẵn."}</span></td>
    <td data-label="As-of (UTC+7)"><span>{time(latest.asOf)}</span><span className="small muted">{basis}</span></td></>;
}
/** Renders observed closing candle cells for a watchlist row. */
function ObservedMarketCells({ symbol, candle, previousCandle }: { symbol: string; candle: ObservedCandle | null; previousCandle: ObservedCandle | null }) {
  if (!candle) return <td colSpan={3} className="wl-row-status">{`Chưa có quan sát ${symbol} đã lưu. Không có giá đóng cửa để hiển thị.`}</td>;
  const delta = previousCandle ? observedCloseChange(candle.close, previousCandle.close) : null;
  const changeClass = delta?.direction === "down" ? "wl-down" : delta?.direction === "up" ? "wl-change" : "muted";
  const volumeLabel = candle.volume !== null && candle.volumeUnit === "shares" ? `${formatObservedVolume(candle.volume, candle.volumeUnit)} cp` : "Không có dữ liệu";
  return <><td data-label="Đóng cửa đã lưu"><strong className="observed-exact-price">{candle.close} VND</strong><span className="small muted">Quan sát: {candle.tradingDate} · KL: {volumeLabel}</span></td>
    <td data-label="Thay đổi / cơ sở điều chỉnh">{delta && previousCandle ? <><strong className={changeClass}>{delta.change} VND ({delta.changePercent}%)</strong><span className="small muted">So với quan sát {previousCandle.tradingDate} · điều chỉnh tổng lợi nhuận (KBS)</span></> : <><strong>Chưa đủ quan sát</strong><span className="small muted">Điều chỉnh tổng lợi nhuận (KBS); lịch phiên chưa xác minh.</span></>}</td>
    <td data-label="Nhãn nguồn & thu thập"><span>Nhãn nguồn: {candle.providerTimeLabel} (không có múi giờ)</span><span className="small muted">Thu thập: {candle.collectedAt} · không phải market as-of</span></td></>;
}

export default function Watchlists() {
  const location = useLocation();
  const mode = watchlistMode(location.search);
  const invalidAccountHref = DEFAULT_MARKET_SOURCE === "observed" ? "/account?source=observed" : "/account";
  if (mode.kind === "invalid") {
    return <div className="account-shell"><a className="skip-link" href="#main">Đến danh sách theo dõi</a><SiteHeader active="watchlists" />
      <main id="main" className="page wl-page"><div className="wl-heading"><div><p className="eyebrow">Không gian nghiên cứu</p><h1>Danh sách theo dõi</h1><p className="intro">Chọn nguồn hiển thị hợp lệ cho danh sách theo dõi của bạn.</p><WatchlistSourceLinks /></div><Link to={invalidAccountHref}>Quản lý tài khoản →</Link></div>
        <section className="state-panel error-panel" role="alert"><h2>Nguồn danh sách theo dõi chưa hợp lệ</h2><p>{mode.message}</p></section>
      </main><footer className="site-footer"><div><span className="footer-brand">MarketPulse VN</span><p>Thông tin chỉ phục vụ minh họa và nghiên cứu, không phải lời khuyên đầu tư.</p></div></footer></div>;
  }
  return <WatchlistView key={mode.kind} source={mode.kind} />;
}

function WatchlistView({ source }: { source: "fixture" | "observed" }) {
  const observed = source === "observed";
  const [account] = useState(() => new AccountSession(() => window.sessionStorage));
  const [manager] = useState(() => new WatchlistSession(account, undefined, source));
  const [auth, setAuth] = useState(account.state);
  const [state, setState] = useState(manager.state);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [rename, setRename] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [invalid, setInvalid] = useState("");
  const [sort, setSort] = useState<WatchlistSortKey>("saved");
  const nameInput = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    document.title = observed ? "Danh sách theo dõi — Dữ liệu đã lưu | MarketPulse VN" : "Danh sách theo dõi | MarketPulse VN"; mounted.current = true;
    const unsubscribe = manager.subscribe((next) => {
      setState(next);
      if (next.phase === "blocked") { setName(""); setQuery(""); setRename(false); setConfirmDelete(false); setInvalid(""); }
    });
    const authUnsubscribe = account.subscribe((next) => { setAuth(next); manager.acceptAccount(next); });
    void account.start();
    const check = () => { account.checkExpiry(); };
    const visibility = () => { if (document.visibilityState === "visible") check(); };
    const pagehide = () => { mounted.current = false; manager.stop(); account.stop(); setName(""); setQuery(""); setRename(false); setConfirmDelete(false); setInvalid(""); };
    const pageshow = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    window.addEventListener("focus", check); document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pagehide); window.addEventListener("pageshow", pageshow);
    return () => { mounted.current = false; unsubscribe(); authUnsubscribe(); manager.stop(); account.stop(); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pagehide", pagehide); window.removeEventListener("pageshow", pageshow); };
  }, [account, manager, observed]);
  const list = state.list;
  const ready = auth.phase === "authenticated" && state.phase === "ready";
  const disabled = !ready || state.busy;
  async function action(mutation: WatchlistMutation) {
    if (disabled) return;
    const token = account.state.session?.token, owner = account.state.user?.id;
    setInvalid(""); await manager.mutate(mutation);
    if (mounted.current && account.state.phase === "authenticated" && account.state.session?.token === token && account.state.user?.id === owner) {
      if (manager.state.phase === "ready" && manager.state.notice.startsWith("Đã")) { setName(""); setRename(false); setConfirmDelete(false); }
      status.current?.focus();
    }
  }
  function submitName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (disabled) return;
    const normalized = watchlistName(name);
    if (!normalized) { setInvalid("Tên cần 1–100 ký tự, không chứa ký tự điều khiển."); nameInput.current?.focus(); return; }
    void action(list ? { kind: "rename", id: list.id, name: normalized } : { kind: "create", name: normalized });
  }
  function nameForm(create: boolean) {
    return <form className="wl-name-form" onSubmit={submitName} noValidate><div><label htmlFor="wl-name">{create ? "Tên danh sách mới" : "Tên mới"}</label><input ref={nameInput} id="wl-name" value={name} disabled={disabled} onChange={(event) => { setName(event.target.value); setInvalid(""); }} aria-invalid={!!invalid} aria-describedby="wl-status" placeholder="Cổ phiếu quan tâm" /></div><button type="submit" className="primary-button" disabled={disabled}>{create ? "Tạo danh sách" : "Lưu tên"}</button>{!create && <button type="button" className="secondary-button" disabled={disabled} onClick={() => { setRename(false); setInvalid(""); }}>Hủy đổi tên</button>}</form>;
  }
  const accountHref = observed ? "/account?source=observed" : DEFAULT_MARKET_SOURCE === "observed" ? "/account?source=fixture" : "/account";
  const dateLabel = (value: string) => value.split("-").reverse().join("/");
  const summary = observed && list && list.symbols.length > 0 ? watchlistObservedSummary(list.symbols, state.rows) : null;
  const orderedSymbols = observed && list ? sortWatchlistSymbols(list.symbols, state.rows, sort) : (list?.symbols ?? []);
  return <div className="account-shell"><a className="skip-link" href="#main">Đến danh sách theo dõi</a><SiteHeader active="watchlists" marketHref={overviewHref(source)} searchHref={searchRootHref(source)} watchlistHref={watchlistHref(source)} accountHref={accountHref} />
    <main id="main" className="page wl-page"><div className="wl-heading"><div><p className="eyebrow">Không gian nghiên cứu</p><h1>Danh sách theo dõi</h1><p className="intro">{observed ? "Một danh sách riêng của tài khoản; chế độ dữ liệu đã lưu đọc danh mục cổ phiếu observed trong registry và quan sát đã lưu từ KBS." : "Một danh sách riêng, tối đa 10 cổ phiếu trong danh mục demo."}</p><WatchlistSourceLinks selected={source} /></div><Link to={accountHref}>Quản lý tài khoản →</Link></div>
      <div className="wl-notice">{observed ? <><strong>Dữ liệu đã lưu · KBS · Không phải giá thị trường hiện tại.</strong><p>OBSERVED KBS DAILY CANDLES — FRESHNESS UNKNOWN · KBS (vnstock) · VND · Việt Nam (UTC+7). Thời điểm nguồn, độ mới và độ đầy đủ chưa xác định; lịch phiên chưa xác minh. Giá cổ phiếu điều chỉnh tổng lợi nhuận (KBS). Phạm vi dữ liệu đã lưu bám theo danh mục cổ phiếu observed trong registry; không chuyển sang dữ liệu minh họa.</p></> : <><strong>Dữ liệu minh họa — không phải giá thị trường hiện tại.</strong><p>SYNTHETIC FIXTURE — NOT MARKET DATA · marketpulse-fixture · VND · Việt Nam (UTC+7). Độ mới: fixture / unknown. Lịch phiên chưa xác minh.</p></>}</div>
      <section className="wl-card" aria-label="Danh sách của bạn" aria-busy={state.busy}>
        <p ref={status} tabIndex={-1} id="wl-status" className={`wl-status${invalid || state.phase === "error" ? " account-error" : ""}`} role="status" aria-live="polite" aria-atomic="true">{invalid || (auth.phase === "authenticated" ? state.notice : auth.phase === "initial" ? "Đang kiểm tra phiên…" : auth.notice)}</p>
        {auth.warning && <p className="account-warning">{auth.warning}</p>}
        {auth.phase === "guest" && <div className="wl-state"><span className="wl-state-icon" aria-hidden="true">▤</span><h2>Danh sách dành riêng cho bạn</h2><p>Đăng nhập tài khoản demo để tạo và lưu danh sách trên máy chủ cục bộ.</p><Link className="primary-button" to={accountHref}>Đăng nhập hoặc đăng ký</Link></div>}
        {auth.phase === "unverified" && <div className="wl-state"><h2>Chưa xác minh được phiên</h2><p>Kiểm tra phiên lại để tải danh sách của bạn.</p><div className="wl-actions"><button className="primary-button" onClick={() => void account.verify()}>Kiểm tra phiên lại</button><button className="secondary-button" onClick={() => void account.signOut()}>Đăng xuất</button></div></div>}
        {["initial", "checking", "logging-out"].includes(auth.phase) && <div className="wl-state"><h2>{auth.phase === "logging-out" ? "Đang đăng xuất…" : "Đang kiểm tra phiên…"}</h2><p>Danh sách chỉ được tải sau khi máy chủ xác nhận tài khoản.</p></div>}
        {auth.phase === "authenticated" && state.phase === "error" && <div className="wl-state"><h2>Chưa thể tải danh sách</h2><p>Mọi thay đổi cần chờ đọc lại thành công.</p><button className="secondary-button" onClick={() => void manager.load()}>Tải lại danh sách</button></div>}
        {auth.phase === "authenticated" && ["loading", "reconciling"].includes(state.phase) && <div className="wl-state"><h2>{state.phase === "reconciling" ? "Đang đối chiếu với máy chủ…" : "Đang tải danh sách…"}</h2></div>}
        {ready && !list && <div className="wl-create"><h2>Tạo danh sách đầu tiên</h2><p>Đặt tên rồi tìm cổ phiếu để thêm vào danh sách.</p>{nameForm(true)}<p className="small muted">Tên từ 1–100 ký tự. Mỗi tài khoản có một danh sách.</p></div>}
        {ready && list && <><div className="wl-list-heading"><div><h2>{list.name}</h2><p className="small muted">{list.symbols.length}/10 cổ phiếu · {auth.user?.email}</p></div><div className="wl-actions"><button className="secondary-button" disabled={disabled || rename} onClick={() => { setName(list.name); setRename(true); setConfirmDelete(false); }}>Đổi tên</button><button className="secondary-button wl-danger" disabled={disabled || confirmDelete} onClick={() => { setConfirmDelete(true); setRename(false); }}>Xóa danh sách</button></div></div>
          <p className="wl-modified small muted">Cập nhật danh sách: {time(list.updatedAt)} (UTC+7). Thời điểm sửa dữ liệu tài khoản, không phải market as-of.</p>
          {rename && <div className="wl-inline">{nameForm(false)}</div>}
          {confirmDelete && <div className="wl-confirm"><p>Xóa “{list.name}” và toàn bộ mã trong danh sách?</p><div className="wl-actions"><button className="secondary-button wl-danger" disabled={disabled} onClick={() => void action({ kind: "delete", id: list.id })}>Xác nhận xóa danh sách</button><button className="secondary-button" disabled={disabled} onClick={() => setConfirmDelete(false)}>Hủy xóa</button></div></div>}
          <div className="wl-add"><h3>Thêm cổ phiếu</h3><form className="wl-search-form" onSubmit={(event) => { event.preventDefault(); void manager.search(query); }}><label htmlFor="wl-query">Mã hoặc tên doanh nghiệp</label><div className="search-controls"><input id="wl-query" value={query} disabled={disabled} onChange={(event) => setQuery(event.target.value)} placeholder={observed ? "Ví dụ: FPT, VCB hoặc Hòa Phát" : "Ví dụ: FPT hoặc Hòa Phát"} aria-describedby="wl-search-status" /><button className="primary-button" disabled={disabled} type="submit">Tìm kiếm</button></div></form><p id="wl-search-status" className="small muted" role="status" aria-live="polite">{state.search.message || (observed ? "Tìm trong danh mục cổ phiếu observed trong registry (kể cả mã chưa có dữ liệu lưu). Chọn Thêm để lưu mã." : "Tìm trong 10 cổ phiếu demo. Chọn Thêm để lưu mã.")}</p>
            {state.search.phase === "error" && <button className="secondary-button" disabled={disabled} onClick={() => void manager.search(query)}>Tìm lại</button>}
            {state.search.response && <ul className="wl-search-results">{state.search.response.data.map((item) => { const symbol = item.asset.symbol, added = list.symbols.includes(symbol), exchange = item.asset.exchange ?? (/^VN:(HOSE|HNX|UPCOM):/.exec(item.asset.assetId)?.[1] ?? "HOSE"), dataStatus = observed && item.hasData !== undefined ? (item.hasData ? " · Đã có dữ liệu lưu" : " · Chưa thu thập dữ liệu") : ""; return <li key={symbol}><div><strong>{symbol}</strong><span>{item.companyName}</span><span className="small muted">{exchange} · VND{dataStatus}</span></div><button className="secondary-button" disabled={disabled || added || list.symbols.length >= 10} aria-label={added ? `${symbol} đã có trong danh sách` : `Thêm ${symbol}`} onClick={() => void action({ kind: "add", id: list.id, symbol })}>{added ? "Đã thêm" : list.symbols.length >= 10 ? "Đủ 10 mã" : "+ Thêm"}</button></li>; })}</ul>}
          </div>
          {!list.symbols.length ? <div className="wl-state"><span className="wl-state-icon" aria-hidden="true">▤</span><h3>Danh sách chưa có cổ phiếu</h3><p>Tìm mã hoặc tên doanh nghiệp phía trên để thêm mã đầu tiên.</p><Link className="detail-link" to={overviewHref(source)}>Xem tổng quan thị trường →</Link></div> : <>
            {summary && (
              <div className="wl-summary" role="region" aria-label="Tóm tắt danh sách theo dõi">
                <div className="wl-summary-stats">
                  <span className="observation-count">Có dữ liệu lưu: {summary.stored}/{summary.total} mã</span>
                  <span className="small price-up">Tăng: {summary.advancing}</span>
                  <span className="small price-down">Giảm: {summary.declining}</span>
                  <span className="small muted">Đứng giá: {summary.unchanged}</span>
                </div>
                {summary.hasMixedDates && summary.dateRange && (
                  <p className="small muted breadth-warning" role="note">Ngày quan sát mới nhất khác nhau ({dateLabel(summary.dateRange.first)} – {dateLabel(summary.dateRange.last)}).</p>
                )}
                <div className="wl-sort" role="group" aria-label="Sắp xếp danh sách theo dõi">
                  <button type="button" className="secondary-button" aria-pressed={sort === "saved"} onClick={() => setSort("saved")}>Thứ tự lưu</button>
                  <button type="button" className="secondary-button" aria-pressed={sort === "changePercent"} onClick={() => setSort("changePercent")}>Thay đổi %</button>
                  <button type="button" className="secondary-button" aria-pressed={sort === "volume"} onClick={() => setSort("volume")}>Khối lượng</button>
                </div>
              </div>
            )}
            <div className="wl-table-wrap"><table className="wl-table"><caption className="sr-only">{observed ? "Cổ phiếu theo dõi và giá đóng cửa từ dữ liệu đã lưu" : "Cổ phiếu theo dõi và giá đóng cửa từ fixture"}</caption><thead><tr><th scope="col">Cổ phiếu</th><th scope="col">{observed ? "Đóng cửa đã lưu" : "Đóng cửa mới nhất"}</th><th scope="col">{observed ? "Thay đổi / cơ sở điều chỉnh" : "Thay đổi / quan sát trước"}</th><th scope="col">{observed ? "Nhãn nguồn & thu thập" : "As-of (UTC+7)"}</th><th scope="col"><span className="sr-only">Thao tác</span></th></tr></thead><tbody>{orderedSymbols.map((symbol) => { const row = state.rows[symbol], profile = equityProfile(symbol), hasStoredRow = Boolean(row?.observedCandle), observedSubtitle = profile ? `${profile.exchange} · ${hasStoredRow ? "Dữ liệu đã lưu" : row?.phase === "ready" ? "Chưa thu thập dữ liệu" : "Cổ phiếu đã đăng ký"}` : "Ngoài phạm vi đã lưu"; return <tr key={symbol}><th scope="row">{observed && !profile ? `${symbol} ↗` : <Link to={observed ? detailHref(symbol, "observed", null, undefined, "observed") : detailHref(symbol, "fixture", null)}>{symbol} ↗</Link>}<span className="small muted">{observed ? observedSubtitle : (row?.response?.data.assets[0].exchange ?? "Cổ phiếu demo")}</span></th>{!observed && row?.phase === "ready" && row.response ? <MarketCells response={row.response} /> : observed && row?.phase === "ready" && row.observedCandle !== undefined ? <ObservedMarketCells symbol={symbol} candle={row.observedCandle} previousCandle={row.observedPreviousCandle ?? null} /> : <td colSpan={3} className="wl-row-status">{row?.message ?? (observed ? "Đang tải quan sát đã lưu…" : "Đang tải giá…")}{row?.phase === "error" && <button className="secondary-button" disabled={disabled} onClick={() => void manager.loadRow(symbol)}>Tải lại giá {symbol}</button>}</td>}<td><button className="secondary-button" disabled={disabled} aria-label={`Bỏ ${symbol} khỏi danh sách`} onClick={() => void action({ kind: "remove", id: list.id, symbol })}>Bỏ mã</button></td></tr>; })}</tbody></table></div>
          </>}
          <p className="wl-footnote small muted">{observed ? "Giá đóng cửa của các cổ phiếu trong danh mục observed giữ nguyên chuỗi thập phân từ quan sát đã lưu ở ngày giao dịch hợp lệ lớn nhất của từng mã; giá cổ phiếu điều chỉnh tổng lợi nhuận theo KBS (làm tròn VND); thay đổi được tính so với quan sát liền trước đã lưu (nếu có) và khối lượng tính bằng cổ phiếu (chưa tách khớp lệnh/thỏa thuận) khi nguồn cung cấp. Nguồn: KBS (vnstock) · tiền tệ/đơn vị: VND · múi giờ tài sản: Asia/Ho_Chi_Minh (UTC+7) · độ mới và độ đầy đủ chưa xác định · lịch phiên chưa xác minh. Nhãn nguồn không có múi giờ; thời điểm thu thập giữ múi giờ gốc và không phải market as-of. Các mã ngoài phạm vi danh mục cổ phiếu observed không chuyển sang dữ liệu minh họa." : "Thay đổi so với quan sát có sẵn trước đó, chưa xác nhận là phiên giao dịch trước. Nguồn: marketpulse-fixture · tiền tệ/đơn vị: VND · múi giờ: Asia/Ho_Chi_Minh (UTC+7) · độ mới chưa xác định · lịch phiên chưa xác minh. Cơ sở điều chỉnh được ghi theo từng mã; không có giá realtime."}</p>
        </>}
      </section>
      {ready && list && auth.session?.token && (
        <RealtimeWatchlistPanel token={auth.session.token} symbols={list.symbols} />
      )}
    </main><footer className="site-footer"><div><span className="footer-brand">MarketPulse VN</span><p>Thông tin chỉ phục vụ minh họa và nghiên cứu, không phải lời khuyên đầu tư.</p></div></footer></div>;
}
