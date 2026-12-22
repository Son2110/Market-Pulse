import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { observedChart } from "./observed-detail.js";
import type { ObservedIndexCandle } from "./observed-market-overview.js";
import { closingChart } from "./stock-detail.js";
import type { IndexHistoryResponse } from "./market-overview.js";

const number = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const date = (value: string) => value.split("-").reverse().join("/");

/** Tracks the rendered width of an element so SVG geometry matches the container. */
function useWidth(ref: RefObject<HTMLElement | SVGSVGElement | null>) {
  const [width, setWidth] = useState(720);
  // Layout effect measures before paint so narrow screens do not flash the 720px default.
  useLayoutEffect(() => {
    const element = ref.current; if (!element) return;
    const resize = () => setWidth(Math.max(200, element.getBoundingClientRect().width));
    resize(); const observer = new ResizeObserver(resize); observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** Fixture VN-Index closing line chart; values are synthetic demo data. */
export function FixtureIndexChart({ candles }: { candles: IndexHistoryResponse["data"]["candles"] }) {
  const svg = useRef<SVGSVGElement>(null); const width = useWidth(svg);
  const chart = closingChart(candles, width);
  const left = width < 480 ? 65 : 80; const right = width < 480 ? width - 40 : width - 80;
  return <section className="detail-card chart-card" aria-labelledby="index-chart-heading">
    <div className="detail-section-heading"><div><h2 id="index-chart-heading">Biểu đồ mức đóng cửa VN-Index</h2><p className="small muted">Dữ liệu minh họa · điểm chỉ số · {candles.length} quan sát</p></div></div>
    <svg ref={svg} className="closing-chart" viewBox={`0 0 ${width} 285`} role="img" aria-labelledby="index-chart-title index-chart-description">
      <title id="index-chart-title">Mức đóng cửa VN-Index minh họa theo ngày</title>
      <desc id="index-chart-description">{candles.map(candle => `${date(candle.tradingDate)}: ${number.format(candle.close)} điểm`).join("; ")}. Chi tiết có trong bảng bên dưới.</desc>
      {chart.ticks.map(tick => <g key={tick.y}><line className="chart-grid" x1={left} x2={right} y1={tick.y} y2={tick.y} /><text className="chart-label" x={width < 480 ? 55 : 68} y={tick.y + 4} textAnchor="end">{number.format(tick.price)}</text></g>)}
      {chart.segments.filter(segment => segment.length > 1).map(segment => <polyline key={segment[0].candle.tradingDate} className="chart-line" points={segment.map(point => `${point.x},${point.y}`).join(" ")} />)}
      {chart.points.map((point, index) => <g key={point.candle.tradingDate}><circle className="chart-point" cx={point.x} cy={point.y} r="5"><title>{date(point.candle.tradingDate)} · {number.format(point.candle.close)} điểm</title></circle>
        {(index === 0 || index === candles.length - 1) && <text className="chart-label" x={point.x} y="257" textAnchor="middle">{date(point.candle.tradingDate)}</text>}</g>)}
    </svg>
    <p className="small muted chart-note">{chart.hasGaps ? "Đường được ngắt khi các quan sát cách nhau hơn một ngày lịch. " : ""}Lịch phiên chưa xác minh; ngày thiếu được giữ trống, không bù hay nội suy.</p>
  </section>;
}

/** Observed VN-Index approximate chart; exact decimal strings stay in the table and the SVG description. */
export function ObservedIndexChart({ candles }: { candles: ObservedIndexCandle[] }) {
  const container = useRef<HTMLDivElement>(null); const width = useWidth(container);
  const chart = observedChart(candles, width);
  return <section className="detail-card chart-card" aria-labelledby="observed-index-chart-heading">
    <div className="detail-section-heading"><div><h2 id="observed-index-chart-heading">Biểu đồ mức đóng cửa VN-Index</h2><p className="small muted">Biểu đồ xấp xỉ · Giá trị chính xác trong bảng · điểm chỉ số</p></div><span className="chart-key">● {candles.length} quan sát</span></div>
    <div ref={container} className="observed-chart-container">{chart.reliable ? <svg className="closing-chart observed-chart" viewBox={`0 0 ${width} 285`} role="img" aria-labelledby="observed-index-chart-title observed-index-chart-description">
      <title id="observed-index-chart-title">Mức đóng cửa VN-Index đã lưu theo ngày, biểu đồ xấp xỉ</title>
      <desc id="observed-index-chart-description">{candles.map(row => `${date(row.tradingDate)}: ${row.close} điểm`).join("; ")}. Không nội suy ngày thiếu. Giá trị chính xác có trong bảng.</desc>
      {[35, 95, 155, 215].map(y => <line key={y} className="chart-grid" x1="32" x2={width - 32} y1={y} y2={y} />)}
      {chart.segments.filter(segment => segment.length > 1).map(segment => <polyline key={segment[0].candle.tradingDate} className="chart-line" points={segment.map(point => `${point.x},${point.y}`).join(" ")} />)}
      {chart.points.map((point, index) => <g key={point.candle.tradingDate}><circle className="chart-point" cx={point.x} cy={point.y} r="4"><title>{date(point.candle.tradingDate)} · {point.candle.close} điểm</title></circle>
        {(index === 0 || index === candles.length - 1 || (width >= 600 && candles.length <= 8)) && <text className="chart-label" x={point.x} y="257" textAnchor={index === 0 ? "start" : index === candles.length - 1 ? "end" : "middle"}>{point.candle.tradingDate.slice(8)}/{point.candle.tradingDate.slice(5, 7)}</text>}</g>)}
    </svg> : <p className="reference-note" role="status">Biểu đồ đã được ẩn vì phần xấp xỉ không thể phân biệt các giá trị một cách đáng tin cậy. Xem giá trị chính xác trong bảng bên dưới.</p>}</div>
    <p className="small muted chart-note">{chart.hasGaps ? "Đường được ngắt qua khoảng cách hơn một ngày lịch. " : ""}Lịch phiên chưa xác minh; ngày thiếu được giữ trống, không bù hay nội suy.</p>
  </section>;
}
