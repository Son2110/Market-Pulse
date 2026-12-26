import { useEffect, useState } from "react";
import { Link } from "react-router";
import { detailHref, fetchObservedLatestBatch, formatObservedVolume, observedErrorMessage, type ObservedLatestBatch } from "./observed-detail.js";
import {
  DEFAULT_HOT_BASKET_SORT,
  hotBasketBreadth,
  hotBasketMovers,
  hotBasketRows,
  nextHotBasketSort,
  type HotBasketFilter,
  type HotBasketMoverTab,
  type HotBasketRow,
  type HotBasketSort,
  type HotBasketSortKey,
} from "./observed-hot-basket.js";
import { HOT_BASKET_EQUITY_SYMBOLS } from "./symbol-registry.js";

type State = { status: "loading" } | { status: "loaded"; batch: ObservedLatestBatch } | { status: "error"; message: string };
const date = (value: string) => value.split("-").reverse().join("/");

type TableColumn =
  | { label: string; sortKey: HotBasketSortKey; align?: "left" | "right" }
  | { label: string; sortKey?: undefined; align?: "left" | "right" };

const TABLE_COLUMNS: TableColumn[] = [
  { label: "Mã", sortKey: "symbol", align: "left" },
  { label: "Sàn", align: "left" },
  { label: "Đóng cửa (VND)", sortKey: "close", align: "right" },
  { label: "Thay đổi", sortKey: "changePercent", align: "right" },
  { label: "Khối lượng (cp)", sortKey: "volume", align: "right" },
  { label: "Ngày quan sát", sortKey: "tradingDate", align: "right" },
  { label: "Nhãn nguồn (không có múi giờ)", align: "left" },
  { label: "Thời điểm thu thập (múi giờ gốc)", align: "left" },
];

const MOVER_TABS: { id: HotBasketMoverTab; label: string; empty: string }[] = [
  { id: "gainers", label: "Tăng mạnh nhất", empty: "Chưa có mã tăng trong dữ liệu đã lưu." },
  { id: "losers", label: "Giảm mạnh nhất", empty: "Chưa có mã giảm trong dữ liệu đã lưu." },
  { id: "volume", label: "Khối lượng cao nhất", empty: "Chưa có dữ liệu khối lượng hợp lệ trong rổ đã lưu." },
];

const deltaClass = (row: HotBasketRow) =>
  row.delta?.direction === "up" ? "price-up" : row.delta?.direction === "down" ? "price-down" : "muted";

/** VN30 latest stored close snapshot, breadth summary, and top movers; loads independently of VN-Index panels. */
export default function ObservedHotBasket() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<HotBasketFilter>("all");
  const [sort, setSort] = useState<HotBasketSort>(DEFAULT_HOT_BASKET_SORT);
  const [moverTab, setMoverTab] = useState<HotBasketMoverTab>("gainers");

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    void fetchObservedLatestBatch(HOT_BASKET_EQUITY_SYMBOLS, controller.signal).then(batch => {
      if (!controller.signal.aborted) setState({ status: "loaded", batch });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ status: "error", message: observedErrorMessage(error) });
    });
    return () => controller.abort();
  }, [attempt]);

  const allView = state.status === "loaded" ? hotBasketRows(state.batch, "all", sort) : null;
  const visibleRows = allView ? (filter === "stored" ? allView.rows.filter(row => row.candle !== null) : allView.rows) : [];
  const breadth = allView ? hotBasketBreadth(allView.rows) : null;
  const movers = allView ? hotBasketMovers(allView.rows, 5) : null;
  const activeMoverMeta = MOVER_TABS.find(tab => tab.id === moverTab) ?? MOVER_TABS[0]!;
  const activeMovers = movers ? movers[moverTab] : [];
  const comparableTotal = breadth ? breadth.advancing + breadth.declining + breadth.unchanged : 0;

  return <section className="detail-card hot-basket" aria-labelledby="hot-basket-heading" aria-busy={state.status === "loading"}>
    <div className="detail-section-heading">
      <div>
        <h2 id="hot-basket-heading">Rổ VN30 · đóng cửa đã lưu mới nhất</h2>
        <p className="small muted">Mỗi mã lấy quan sát có ngày giao dịch lớn nhất đã lưu. Giá cổ phiếu điều chỉnh tổng lợi nhuận (KBS); thay đổi tính so với quan sát liền trước đã lưu, lịch phiên chưa xác minh.</p>
      </div>
      {allView && <span className="observation-count">Đã có dữ liệu lưu: {allView.stored}/{allView.total} mã</span>}
    </div>
    {state.status === "loading" && <p className="state-panel overview-state" role="status">Đang tải snapshot VN30 đã lưu…</p>}
    {state.status === "error" && <div className="state-panel error-panel overview-state" role="alert"><h3>Chưa thể đọc snapshot VN30</h3><p>{state.message}</p><button className="secondary-button" type="button" onClick={() => setAttempt(value => value + 1)}>Thử lại bảng VN30</button></div>}
    {allView && breadth && movers && (allView.stored === 0 ? <div className="state-panel overview-state" role="status"><h3>Chưa có dữ liệu VN30 đã lưu</h3><p>0/{allView.total} mã có quan sát. Độ đầy đủ chưa xác định.</p><button className="secondary-button" type="button" onClick={() => setAttempt(value => value + 1)}>Tải lại bảng VN30</button></div> : <>
      <div className="hot-basket-breadth" role="region" aria-label="Độ rộng rổ VN30 đã lưu">
        <div className="breadth-header">
          <h3>Độ rộng rổ VN30 đã lưu ({breadth.stored}/{breadth.total} mã)</h3>
          <p className="small muted">Chỉ tính trong các mã VN30 đã có dữ liệu lưu; không đại diện toàn sàn HOSE.</p>
        </div>
        {breadth.hasMixedDates && breadth.dateRange && (
          <p className="small muted breadth-warning" role="note">
            Ngày quan sát mới nhất khác nhau giữa các mã ({date(breadth.dateRange.first)} – {date(breadth.dateRange.last)}).
          </p>
        )}
        <dl className="breadth-counts">
          <div><dt>Tăng</dt><dd className="price-up">{breadth.advancing}</dd></div>
          <div><dt>Giảm</dt><dd className="price-down">{breadth.declining}</dd></div>
          <div><dt>Đứng giá</dt><dd className="muted">{breadth.unchanged}</dd></div>
          <div><dt>Chưa đủ dữ liệu</dt><dd className="muted">{breadth.noChangeData}</dd></div>
        </dl>
        {comparableTotal > 0 && (
          <div className="breadth-bar" aria-hidden="true">
            {breadth.advancing > 0 && <span className="breadth-seg-up" style={{ width: `${(breadth.advancing / comparableTotal) * 100}%` }} />}
            {breadth.unchanged > 0 && <span className="breadth-seg-flat" style={{ width: `${(breadth.unchanged / comparableTotal) * 100}%` }} />}
            {breadth.declining > 0 && <span className="breadth-seg-down" style={{ width: `${(breadth.declining / comparableTotal) * 100}%` }} />}
          </div>
        )}
      </div>

      <div className="hot-basket-movers" role="region" aria-label="Biến động nổi bật rổ VN30">
        <div className="movers-header">
          <h3>Biến động nổi bật rổ VN30 (top 5)</h3>
          <div className="movers-tabs" role="group" aria-label="Nhóm biến động rổ VN30">
            {MOVER_TABS.map(tab => (
              <button key={tab.id} type="button" className="secondary-button" aria-pressed={moverTab === tab.id} onClick={() => setMoverTab(tab.id)}>
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        {activeMovers.length === 0 ? (
          <p className="small muted movers-empty">{activeMoverMeta.empty}</p>
        ) : (
          <ol className="movers-list">
            {activeMovers.map(row => (
              <li key={row.symbol} className="movers-item">
                <div className="movers-symbol">
                  <Link to={detailHref(row.symbol, "observed", null, undefined, "observed")}>{row.symbol}</Link>
                  <span className="small muted">{row.exchange} · {date(row.candle!.tradingDate)}</span>
                </div>
                <div className="movers-metrics">
                  <span className="observed-exact-price">{row.candle!.close} VND</span>
                  {row.delta ? (
                    <span className={`small ${deltaClass(row)}`}>{row.delta.change} VND ({row.delta.changePercent}%)</span>
                  ) : (
                    <span className="small muted">Chưa đủ quan sát</span>
                  )}
                  <span className="small muted">{formatObservedVolume(row.candle!.volume, row.candle!.volumeUnit, true)}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="hot-basket-filter" role="group" aria-label="Lọc bảng VN30">
        <button type="button" className="secondary-button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>Tất cả ({allView.total})</button>
        <button type="button" className="secondary-button" aria-pressed={filter === "stored"} onClick={() => setFilter("stored")}>Đã có dữ liệu ({allView.stored})</button>
      </div>
      <div className="table-scroll" role="region" aria-label="Bảng snapshot VN30, cuộn ngang để xem đủ cột" tabIndex={0}>
        <table className="history-table hot-basket-table">
          <caption className="sr-only">Giá đóng cửa đã lưu mới nhất của rổ VN30 bằng VND, thay đổi so với quan sát liền trước và khối lượng bằng cổ phiếu (chưa tách khớp lệnh/thỏa thuận). Giá giữ nguyên chuỗi thập phân; mã chưa thu thập không có giá.</caption>
          <thead>
            <tr>
              {TABLE_COLUMNS.map(col => {
                if (!col.sortKey) return <th scope="col" key={col.label}>{col.label}</th>;
                const sortKey = col.sortKey;
                const isActive = sort.key === sortKey;
                const ariaSort = isActive ? (sort.direction === "asc" ? "ascending" : "descending") : "none";
                const indicator = isActive ? (sort.direction === "asc" ? "▲" : "▼") : "⇅";
                return (
                  <th scope="col" key={col.label} aria-sort={ariaSort}>
                    <button
                      type="button"
                      className={`sort-button${col.align === "left" ? " sort-button-left" : ""}`}
                      onClick={() => setSort(current => nextHotBasketSort(current, sortKey))}
                    >
                      <span>{col.label}</span>
                      <span className="sort-indicator" aria-hidden="true">{indicator}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map(row => (
              <tr key={row.symbol}>
                <th scope="row"><Link to={detailHref(row.symbol, "observed", null, undefined, "observed")}>{row.symbol}</Link></th>
                <td>{row.exchange}</td>
                {row.candle ? <>
                  <td className="observed-exact-price">{row.candle.close}</td>
                  <td>{row.delta && row.previousCandle ? <><span className={deltaClass(row)}>{row.delta.change} VND ({row.delta.changePercent}%)</span><br /><span className="small muted">so với {date(row.previousCandle.tradingDate)}</span></> : <span className="small muted">Chưa đủ quan sát</span>}</td>
                  <td>{formatObservedVolume(row.candle.volume, row.candle.volumeUnit)}</td>
                  <td>{date(row.candle.tradingDate)}</td>
                  <td>{row.candle.providerTimeLabel}</td>
                  <td>{row.candle.collectedAt}</td>
                </> : <td colSpan={6}>Chưa thu thập dữ liệu</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted observations-note">KBS · độ mới và thời điểm quan sát từ nguồn chưa xác định · lịch phiên chưa xác minh.</p></>)}
  </section>;
}
