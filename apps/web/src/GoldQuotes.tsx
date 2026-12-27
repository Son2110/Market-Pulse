import { useEffect, useRef, useState, type FormEvent } from "react";
import SiteHeader from "./SiteHeader.js";
import {
  GoldError,
  defaultGoldRange,
  fetchGoldHistory,
  fetchGoldLatest,
  formatGoldProduct,
  formatGoldUnit,
  goldErrorMessage,
  validGoldDateRange,
  type GoldProductFilter,
  type GoldQuoteRow,
  type GoldReadResponse,
  type GoldUnit,
} from "./gold-quotes.js";
import "./gold-quotes.css";

type LoadState =
  | { status: "loading" }
  | { status: "loaded"; response: GoldReadResponse }
  | { status: "error"; disabled: boolean; message: string };

const formatDate = (value: string) => value.split("-").reverse().join("/");
const formatNullable = (value: string | null) => value ?? "Không có dữ liệu";

const PRODUCT_FILTERS: { id: GoldProductFilter; label: string }[] = [
  { id: "all", label: "Tất cả" },
  { id: "gold_bar_sjc", label: "Vàng miếng SJC" },
  { id: "plain_ring_9999", label: "Nhẫn trơn 999.9 PNJ" },
];

export default function GoldQuotes() {
  const [unit, setUnit] = useState<GoldUnit>("vnd_per_tael");
  const [productFilter, setProductFilter] = useState<GoldProductFilter>("all");
  const [attempt, setAttempt] = useState(0);
  const [latest, setLatest] = useState<LoadState>({ status: "loading" });
  const [selected, setSelected] = useState<GoldQuoteRow | null>(null);
  const selectedAssetIdRef = useRef<string | null>(null);
  const [range, setRange] = useState<{ from: string; to: string }>({ from: "2026-09-11", to: "2026-09-25" });
  const [draftRange, setDraftRange] = useState<{ from: string; to: string }>({ from: "2026-09-11", to: "2026-09-25" });
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [history, setHistory] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    document.title = "Giá vàng (bản tổng hợp) | MarketPulse VN";
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLatest({ status: "loading" });
    void fetchGoldLatest({ unit, product: productFilter }, controller.signal).then(response => {
      if (controller.signal.aborted) return;
      setLatest({ status: "loaded", response });
      const currentId = selectedAssetIdRef.current;
      const match = currentId ? response.data.find(row => row.assetId === currentId) : undefined;
      if (match) {
        setSelected(match);
        return;
      }
      const first = response.data[0] ?? null;
      selectedAssetIdRef.current = first?.assetId ?? null;
      setSelected(first);
      if (first) {
        const initial = defaultGoldRange(first.time.referenceDate);
        setRange(initial);
        setDraftRange(initial);
        setRangeError(null);
      }
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      selectedAssetIdRef.current = null;
      setSelected(null);
      setLatest({
        status: "error",
        disabled: error instanceof GoldError && error.kind === "disabled",
        message: goldErrorMessage(error),
      });
    });
    return () => controller.abort();
  }, [unit, productFilter, attempt]);

  const selectedAssetId = selected?.assetId ?? null;
  const selectedProduct = selected?.product ?? null;
  const selectedBrand = selected?.brand ?? null;
  const selectedPurity = selected?.purity ?? null;
  const selectedRegion = selected?.region ?? null;

  useEffect(() => {
    if (!selectedAssetId || !selectedProduct || !selectedBrand || !selectedPurity) return;
    const controller = new AbortController();
    setHistory({ status: "loading" });
    void fetchGoldHistory({
      product: selectedProduct,
      brand: selectedBrand,
      purity: selectedPurity,
      region: selectedRegion,
      from: range.from,
      to: range.to,
      unit,
    }, controller.signal).then(response => {
      if (!controller.signal.aborted) setHistory({ status: "loaded", response });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setHistory({
          status: "error",
          disabled: error instanceof GoldError && error.kind === "disabled",
          message: goldErrorMessage(error),
        });
      }
    });
    return () => controller.abort();
  }, [selectedAssetId, selectedProduct, selectedBrand, selectedPurity, selectedRegion, range.from, range.to, unit, historyAttempt]);

  function selectSeries(row: GoldQuoteRow) {
    selectedAssetIdRef.current = row.assetId;
    setSelected(row);
    const initial = defaultGoldRange(row.time.referenceDate);
    setRange(initial);
    setDraftRange(initial);
    setRangeError(null);
  }

  function submitRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validGoldDateRange(draftRange.from, draftRange.to)) {
      setRangeError("Vui lòng chọn khoảng ngày hợp lệ (tối đa 32 ngày lịch liên tiếp, từ ngày ≤ đến ngày).");
      return;
    }
    setRangeError(null);
    setRange({ from: draftRange.from, to: draftRange.to });
  }

  const unitLabel = formatGoldUnit(unit);

  return <>
    <a className="skip-link" href="#main">Đến nội dung giá vàng</a>
    <SiteHeader active="gold" />
    <main id="main" className="page gold-page">
      <section className="gold-hero" aria-labelledby="gold-heading">
        <p className="eyebrow">Thị trường kim loại quý</p>
        <h1 id="gold-heading">Giá vàng (dữ liệu tổng hợp)</h1>
        <p className="intro">Bảng báo giá vàng theo hợp đồng dữ liệu đã lưu để kiểm thử giao diện; không phải giá thị trường thật.</p>
      </section>

      <div className="demo-notice" role="note">
        <span aria-hidden="true">ⓘ</span>
        <div>
          <strong>SYNTHETIC FIXTURE — NOT MARKET DATA</strong>
          <p>Nguồn: <code>marketpulse-fixture</code> · Chế độ: <code>fixture</code> · Độ mới: <code>fixture / unknown</code> · Múi giờ: <code>Asia/Ho_Chi_Minh</code> (UTC+7). Dữ liệu phục vụ kiểm thử, không phải lời khuyên đầu tư.</p>
        </div>
      </div>

      <div className="gold-controls">
        <div className="filter-group" role="group" aria-label="Đơn vị hiển thị giá vàng">
          <button type="button" className="secondary-button" aria-pressed={unit === "vnd_per_tael"} onClick={() => setUnit("vnd_per_tael")}>VND / lượng</button>
          <button type="button" className="secondary-button" aria-pressed={unit === "vnd_per_chi"} onClick={() => setUnit("vnd_per_chi")}>VND / chỉ</button>
        </div>
        <div className="filter-group" role="group" aria-label="Lọc sản phẩm vàng">
          {PRODUCT_FILTERS.map(item => (
            <button key={item.id} type="button" className="secondary-button" aria-pressed={productFilter === item.id} onClick={() => setProductFilter(item.id)}>{item.label}</button>
          ))}
        </div>
      </div>

      <section className="detail-card gold-section" aria-labelledby="gold-latest-heading" aria-busy={latest.status === "loading"}>
        <div className="detail-section-heading">
          <div>
            <h2 id="gold-latest-heading">Báo giá vàng mới nhất ({unitLabel})</h2>
            <p className="small muted">Giữ nguyên chuỗi thập phân từ máy chủ; quy đổi đơn vị do API thực hiện (<code>vnd_per_chi</code> chia chính xác 10).</p>
          </div>
          {latest.status === "loaded" && (
            <span className="observation-count">Hệ số quy đổi: {latest.response.metadata.presentationConversionFactor}</span>
          )}
        </div>

        {latest.status === "loading" && <p className="state-panel" role="status">Đang tải báo giá vàng…</p>}
        {latest.status === "error" && (
          <div className={`state-panel${latest.disabled ? "" : " error-panel"}`} role={latest.disabled ? "status" : "alert"}>
            <h3>{latest.disabled ? "Tính năng đọc giá vàng đang tắt" : "Chưa thể tải báo giá vàng"}</h3>
            <p>{latest.message}</p>
            <button type="button" className="secondary-button" onClick={() => setAttempt(value => value + 1)}>Thử lại</button>
          </div>
        )}
        {latest.status === "loaded" && latest.response.data.length === 0 && (
          <div className="state-panel" role="status">
            <h3>Chưa có báo giá vàng đã lưu</h3>
            <p className="small muted">Kho lưu hiện không có bản ghi khớp bộ lọc (độ đầy đủ: <code>unknown</code>).</p>
          </div>
        )}
        {latest.status === "loaded" && latest.response.data.length > 0 && (
          <div className="table-scroll" role="region" aria-label="Bảng báo giá vàng mới nhất, cuộn ngang để xem đủ cột" tabIndex={0}>
            <table className="history-table gold-table">
              <caption className="sr-only">Báo giá vàng tổng hợp theo {unitLabel}. Giữ nguyên chuỗi thập phân và gắn cờ chất lượng dữ liệu.</caption>
              <thead>
                <tr>
                  <th scope="col">Sản phẩm</th>
                  <th scope="col">Khu vực</th>
                  <th scope="col">Mua vào ({unitLabel})</th>
                  <th scope="col">Bán ra ({unitLabel})</th>
                  <th scope="col">Chênh lệch ({unitLabel})</th>
                  <th scope="col">Thời điểm nguồn (as-of)</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {latest.response.data.map(row => {
                  const isSelected = selected?.assetId === row.assetId;
                  return (
                    <tr key={row.assetId}>
                      <th scope="row">
                        <span>{formatGoldProduct(row.product, row.brand)}</span>
                        <span className="small muted gold-subtext">Tuổi vàng {row.purity}</span>
                      </th>
                      <td>{row.region ?? "Không áp dụng / không nêu khu vực"}</td>
                      <td className="gold-decimal">{formatNullable(row.quotes.buy)}</td>
                      <td className="gold-decimal">{formatNullable(row.quotes.sell)}</td>
                      <td className="gold-decimal">
                        <span>{formatNullable(row.quotes.spread)}</span>
                        {row.qualityFlags.priceIntegrity === "spread_inverted" && (
                          <span className="small price-down gold-subtext">Cảnh báo: spread âm (spread_inverted)</span>
                        )}
                      </td>
                      <td>
                        <span>{row.time.sourceAsOf ?? "Chưa xác định"}</span>
                        <span className="small muted gold-subtext">Thu thập: {row.time.collectedAt}</span>
                      </td>
                      <td>
                        <button type="button" className="secondary-button gold-row-btn" aria-pressed={isSelected} onClick={() => selectSeries(row)}>
                          {isSelected ? "Đang xem" : "Xem lịch sử"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {latest.status === "loaded" && selected && (
        <section className="detail-card gold-section" aria-labelledby="gold-history-heading" aria-busy={history.status === "loading"}>
          <div className="detail-section-heading">
            <div>
              <h2 id="gold-history-heading">Lịch sử {formatGoldProduct(selected.product, selected.brand)} ({selected.region ?? "không nêu khu vực"})</h2>
              <p className="small muted">Khoảng ngày tham chiếu theo <code>referenceDate</code>, tối đa 32 ngày lịch liên tiếp.</p>
            </div>
          </div>

          <form className="gold-range-form" onSubmit={submitRange} noValidate>
            <label>Từ ngày
              <input type="date" value={draftRange.from} aria-invalid={rangeError !== null} aria-describedby={rangeError ? "gold-range-error" : undefined} onChange={event => setDraftRange(prev => ({ ...prev, from: event.target.value }))} />
            </label>
            <label>Đến ngày
              <input type="date" value={draftRange.to} aria-invalid={rangeError !== null} aria-describedby={rangeError ? "gold-range-error" : undefined} onChange={event => setDraftRange(prev => ({ ...prev, to: event.target.value }))} />
            </label>
            <button type="submit" className="primary-button">Xem lịch sử</button>
          </form>
          {rangeError && <p id="gold-range-error" className="small price-down" role="alert">{rangeError}</p>}

          {history.status === "loading" && <p className="state-panel" role="status">Đang tải lịch sử giá vàng…</p>}
          {history.status === "error" && (
            <div className="state-panel error-panel" role="alert">
              <h3>Chưa thể tải lịch sử giá vàng</h3>
              <p>{history.message}</p>
              <button type="button" className="secondary-button" onClick={() => setHistoryAttempt(value => value + 1)}>Thử lại lịch sử</button>
            </div>
          )}
          {history.status === "loaded" && history.response.data.length === 0 && (
            <div className="state-panel" role="status">
              <h3>Không có dữ liệu trong khoảng {formatDate(range.from)} – {formatDate(range.to)}</h3>
              <p className="small muted">Độ đầy đủ: <code>unknown</code>. Thử mở rộng hoặc chọn khoảng ngày khác.</p>
            </div>
          )}
          {history.status === "loaded" && history.response.data.length > 0 && <>
            <div className="table-scroll" role="region" aria-label="Bảng lịch sử giá vàng, cuộn ngang để xem đủ cột" tabIndex={0}>
              <table className="history-table gold-table">
                <caption className="sr-only">Lịch sử báo giá vàng {formatGoldProduct(selected.product, selected.brand)} từ {formatDate(range.from)} đến {formatDate(range.to)}.</caption>
                <thead>
                  <tr>
                    <th scope="col">Ngày tham chiếu</th>
                    <th scope="col">Mua vào ({unitLabel})</th>
                    <th scope="col">Bán ra ({unitLabel})</th>
                    <th scope="col">Chênh lệch ({unitLabel})</th>
                    <th scope="col">Chất lượng</th>
                    <th scope="col">Thời điểm nguồn (as-of)</th>
                  </tr>
                </thead>
                <tbody>
                  {history.response.data.map(row => (
                    <tr key={row.snapshotId}>
                      <th scope="row">
                        <span>{formatDate(row.time.referenceDate)}</span>
                        <span className="small muted gold-subtext">{row.time.referenceDateType}</span>
                      </th>
                      <td className="gold-decimal">{formatNullable(row.quotes.buy)}</td>
                      <td className="gold-decimal">{formatNullable(row.quotes.sell)}</td>
                      <td className="gold-decimal">{formatNullable(row.quotes.spread)}</td>
                      <td>
                        <span className={row.qualityFlags.priceIntegrity === "spread_inverted" ? "price-down" : "muted"}>
                          {row.qualityFlags.priceIntegrity}
                        </span>
                        <span className="small muted gold-subtext">Nguồn: {row.qualityFlags.sourceTimestampStatus} · KV: {row.qualityFlags.regionStatus}</span>
                      </td>
                      <td>
                        <span>{row.time.sourceAsOf ?? "Chưa xác định"}</span>
                        <span className="small muted gold-subtext">Gốc: {row.provenance.originalUnit} (×{row.provenance.conversionFactor})</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted observations-note">
              Tính nhất quán: <code>{history.response.metadata.consistency}</code> · Hệ số trình bày: <code>{history.response.metadata.presentationConversionFactor}</code> · Độ mới: <code>{history.response.metadata.freshness}</code>.
            </p>
          </>}
        </section>
      )}
    </main>
    <footer className="site-footer"><div><span className="footer-brand">MarketPulse VN</span><p>Thông tin chỉ phục vụ minh họa và nghiên cứu, không phải lời khuyên đầu tư.</p></div></footer>
  </>;
}
