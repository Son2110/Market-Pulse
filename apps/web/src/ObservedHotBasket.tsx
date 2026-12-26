import { useEffect, useState } from "react";
import { Link } from "react-router";
import { detailHref, fetchObservedLatestBatch, formatObservedVolume, observedCloseChange, observedErrorMessage, type ObservedLatestBatch } from "./observed-detail.js";
import { hotBasketRows, type HotBasketFilter } from "./observed-hot-basket.js";
import { HOT_BASKET_EQUITY_SYMBOLS } from "./symbol-registry.js";

type State = { status: "loading" } | { status: "loaded"; batch: ObservedLatestBatch } | { status: "error"; message: string };
const date = (value: string) => value.split("-").reverse().join("/");

/** VN30 latest stored close snapshot; loads independently of the VN-Index panels. */
export default function ObservedHotBasket() {
  const [state, setState] = useState<State>({ status: "loading" }); const [attempt, setAttempt] = useState(0); const [filter, setFilter] = useState<HotBasketFilter>("all");
  useEffect(() => {
    const controller = new AbortController(); setState({ status: "loading" });
    void fetchObservedLatestBatch(HOT_BASKET_EQUITY_SYMBOLS, controller.signal).then(batch => {
      if (!controller.signal.aborted) setState({ status: "loaded", batch });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ status: "error", message: observedErrorMessage(error) });
    });
    return () => controller.abort();
  }, [attempt]);
  const view = state.status === "loaded" ? hotBasketRows(state.batch, filter) : null;
  return <section className="detail-card hot-basket" aria-labelledby="hot-basket-heading" aria-busy={state.status === "loading"}>
    <div className="detail-section-heading"><div><h2 id="hot-basket-heading">Rổ VN30 · đóng cửa đã lưu mới nhất</h2><p className="small muted">Mỗi mã lấy quan sát có ngày giao dịch lớn nhất đã lưu. Giá cổ phiếu điều chỉnh tổng lợi nhuận (KBS); thay đổi tính so với quan sát liền trước đã lưu, lịch phiên chưa xác minh.</p></div>
      {view && <span className="observation-count">Đã có dữ liệu lưu: {view.stored}/{view.total} mã</span>}</div>
    {state.status === "loading" && <p className="state-panel overview-state" role="status">Đang tải snapshot VN30 đã lưu…</p>}
    {state.status === "error" && <div className="state-panel error-panel overview-state" role="alert"><h3>Chưa thể đọc snapshot VN30</h3><p>{state.message}</p><button className="secondary-button" type="button" onClick={() => setAttempt(value => value + 1)}>Thử lại bảng VN30</button></div>}
    {view && (view.stored === 0 ? <div className="state-panel overview-state" role="status"><h3>Chưa có dữ liệu VN30 đã lưu</h3><p>0/{view.total} mã có quan sát. Độ đầy đủ chưa xác định.</p><button className="secondary-button" type="button" onClick={() => setAttempt(value => value + 1)}>Tải lại bảng VN30</button></div> : <>
      <div className="hot-basket-filter" role="group" aria-label="Lọc bảng VN30">
        <button type="button" className="secondary-button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>Tất cả ({view.total})</button>
        <button type="button" className="secondary-button" aria-pressed={filter === "stored"} onClick={() => setFilter("stored")}>Đã có dữ liệu ({view.stored})</button>
      </div>
      <div className="table-scroll" role="region" aria-label="Bảng snapshot VN30, cuộn ngang để xem đủ cột" tabIndex={0}>
        <table className="history-table hot-basket-table"><caption className="sr-only">Giá đóng cửa đã lưu mới nhất của rổ VN30 bằng VND, thay đổi so với quan sát liền trước và khối lượng bằng cổ phiếu (chưa tách khớp lệnh/thỏa thuận). Giá giữ nguyên chuỗi thập phân; mã chưa thu thập không có giá.</caption>
          <thead><tr>{["Mã", "Sàn", "Đóng cửa (VND)", "Thay đổi", "Khối lượng (cp)", "Ngày quan sát", "Nhãn nguồn (không có múi giờ)", "Thời điểm thu thập (múi giờ gốc)"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{view.rows.map(row => {
            const delta = row.candle && row.previousCandle ? observedCloseChange(row.candle.close, row.previousCandle.close) : null;
            const changeClass = delta?.direction === "up" ? "price-up" : delta?.direction === "down" ? "price-down" : "muted";
            return <tr key={row.symbol}><th scope="row"><Link to={detailHref(row.symbol, "observed", null, undefined, "observed")}>{row.symbol}</Link></th><td>{row.exchange}</td>
              {row.candle ? <><td className="observed-exact-price">{row.candle.close}</td><td>{delta && row.previousCandle ? <><span className={changeClass}>{delta.change} VND ({delta.changePercent}%)</span><br /><span className="small muted">so với {date(row.previousCandle.tradingDate)}</span></> : <span className="small muted">Chưa đủ quan sát</span>}</td><td>{formatObservedVolume(row.candle.volume, row.candle.volumeUnit)}</td><td>{date(row.candle.tradingDate)}</td><td>{row.candle.providerTimeLabel}</td><td>{row.candle.collectedAt}</td></> : <td colSpan={6}>Chưa thu thập dữ liệu</td>}</tr>;
          })}</tbody>
        </table>
      </div>
      <p className="small muted observations-note">KBS · độ mới và thời điểm quan sát từ nguồn chưa xác định · lịch phiên chưa xác minh.</p></>)}
  </section>;
}
