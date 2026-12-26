import {
  OBSERVED_DATASET,
  OBSERVED_INDEX_CANDLE_KEYS,
  isValidObservedSource,
  validObservedRange,
  type ObservedIndexCandle,
  type ObservedIndexHistory,
  type ObservedIndexLatestWindow,
  type ObservedRange,
} from "@marketpulse/contracts/observed";
import {
  compareCanonicalDecimal,
  hasExactKeys,
  isPositiveCanonicalDecimal,
  isValidCalendarDate,
  isValidCollectedTimestamp,
  isValidProviderClock,
  matchesExactFields,
} from "@marketpulse/contracts/validation";
import { DEFAULT_MARKET_SOURCE, type MarketSource } from "./market-source.js";
import { sampleRange } from "./observed-detail.js";

export type { ObservedIndexCandle, ObservedIndexHistory, ObservedIndexLatestWindow };

export type OverviewMode = { kind: "fixture" } | { kind: "observed"; range: ObservedRange } | { kind: "latest" } | { kind: "invalid"; message: string };
/** Resolves the market overview mode from URL query parameters, falling back to defaultSource. */
export function overviewMode(search: string, defaultSource: MarketSource = DEFAULT_MARKET_SOURCE): OverviewMode {
  const parameters = new URLSearchParams(search);
  const invalid: OverviewMode = { kind: "invalid", message: "Nguồn hoặc khoảng ngày không hợp lệ. Chọn một nguồn và hai ngày hợp lệ, chênh lệch tối đa 31 ngày (32 ngày lịch)." };
  if ([...parameters.keys()].some(key => !["source", "from", "to", "window"].includes(key) || parameters.getAll(key).length !== 1)) return invalid;
  const source = parameters.get("source");
  if (source === "fixture" || (source === null && defaultSource === "fixture")) {
    return parameters.has("from") || parameters.has("to") || parameters.has("window") ? invalid : { kind: "fixture" };
  }
  if (source !== null && source !== "observed") return invalid;
  if (parameters.has("window")) return parameters.get("window") === "latest" && !parameters.has("from") && !parameters.has("to") ? { kind: "latest" } : invalid;
  if (source === null && !parameters.has("from") && !parameters.has("to")) return { kind: "latest" };
  const range = { from: parameters.get("from") ?? "", to: parameters.get("to") ?? "" };
  return validObservedRange(range) ? { kind: "observed", range } : invalid;
}
/** Builds a market overview URL, preserving explicit source when overriding defaultSource. */
export function overviewHref(source: "fixture" | "observed", range?: ObservedRange, defaultSource: MarketSource = DEFAULT_MARKET_SOURCE): string {
  if (source === "fixture") return defaultSource === "observed" ? "/market?source=fixture" : "/market";
  return `/market?${new URLSearchParams(range ? { source, ...range } : { source, window: "latest" })}`;
}

const asset = { assetId: "VN:INDEX:VNINDEX", symbol: "VNINDEX", assetType: "index", currency: null, unit: "index_point", timezone: "Asia/Ho_Chi_Minh" };
export function isObservedIndexLatestWindow(value: unknown): value is ObservedIndexLatestWindow {
  if (!hasExactKeys(value, ["data", "meta"]) || !hasExactKeys(value.data, ["dataset", "asset"]) || !matchesExactFields(value.data.asset, asset) || !matchesExactFields(value.data.dataset, OBSERVED_DATASET as unknown as Record<string, unknown>)
    || !hasExactKeys(value.meta, ["status", "provider", "interval", "latestTradingDate", "range", "calendarDays", "sourceAsOf", "freshness", "completeness", "selectionSemantics"])) return false;
  const meta = value.meta;
  if (meta.provider !== "KBS" || meta.interval !== "1d" || meta.calendarDays !== 30 || meta.sourceAsOf !== null || meta.freshness !== "unknown"
    || meta.completeness !== "unknown" || meta.selectionSemantics !== "max_stored_trading_date") return false;
  if (meta.status === "no_data") return meta.range === null && meta.latestTradingDate === null;
  if (meta.status !== "available" || !isValidCalendarDate(meta.latestTradingDate)) return false;
  const from = new Date(Math.max(Date.parse("0001-01-01"), Date.parse(meta.latestTradingDate) - 29 * 86400_000)).toISOString().slice(0, 10);
  return matchesExactFields(meta.range, { from, to: meta.latestTradingDate });
}
export async function fetchObservedIndexLatestWindow(signal: AbortSignal, request: typeof fetch = fetch, timeoutMs = 10_000): Promise<ObservedIndexLatestWindow> {
  signal.throwIfAborted();
  const timeout = new AbortController(); const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request("/api/observed/assets/VNINDEX/latest-window", { signal: AbortSignal.any([signal, timeout.signal]), cache: "no-store", headers: { Accept: "application/json" } });
    if (response.status === 400) throw new ObservedIndexError("invalid");
    if (response.status === 404) throw new ObservedIndexError("missing");
    if (!response.ok) throw new ObservedIndexError("unavailable");
    let body: unknown; try { body = await response.json(); } catch { throw new ObservedIndexError("response"); }
    signal.throwIfAborted(); timeout.signal.throwIfAborted();
    if (!isObservedIndexLatestWindow(body)) throw new ObservedIndexError("response");
    return body;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw new ObservedIndexError("timeout");
    if (error instanceof ObservedIndexError) throw error;
    throw new ObservedIndexError("network");
  } finally { clearTimeout(timer); }
}
export function isObservedIndexHistory(value: unknown, range: ObservedRange): value is ObservedIndexHistory {
  if (!validObservedRange(range) || !hasExactKeys(value, ["data", "meta"]) || !hasExactKeys(value.data, ["dataset", "asset", "candles"]) || !matchesExactFields(value.data.asset, asset) || !matchesExactFields(value.data.dataset, OBSERVED_DATASET as unknown as Record<string, unknown>)
    || !Array.isArray(value.data.candles) || value.data.candles.length > 32 || !hasExactKeys(value.meta, ["status", "provider", "interval", "requestedRange", "returnedRange", "sourceAsOf", "completeness", "selectionSemantics"])) return false;
  const { candles } = value.data; const meta = value.meta;
  if (meta.provider !== "KBS" || meta.interval !== "1d" || meta.sourceAsOf !== null || meta.completeness !== "unknown" || meta.selectionSemantics !== "per_bar_max_collected_at_utc_microseconds_then_content_digest"
    || !matchesExactFields(meta.requestedRange, { ...range }) || meta.status !== (candles.length ? "available" : "no_data")) return false;
  let previous = "";
  for (const row of candles) {
    if (!hasExactKeys(row, OBSERVED_INDEX_CANDLE_KEYS) || !["assetId", "currency", "unit", "timezone"].every(key => row[key] === asset[key as keyof typeof asset]) || row.interval !== "1d" || row.adjustmentBasis !== "not_applicable"
      || row.volume !== null || row.volumeUnit !== "not_available" || row.sourceAsOf !== null || row.timeProvenance !== "provider_naive_calendar_label" || !isValidObservedSource(row.source)
      || !isValidCalendarDate(row.tradingDate) || row.tradingDate < range.from || row.tradingDate > range.to || row.tradingDate <= previous
      || typeof row.providerTimeLabel !== "string" || row.providerTimeLabel.length > 26 || !isValidProviderClock(row.providerTimeLabel) || row.providerTimeLabel.slice(0, 10) !== row.tradingDate || !isValidCollectedTimestamp(row.collectedAt)
      || ![row.barId, row.contentDigest].every(hash => typeof hash === "string" && /^[a-f0-9]{64}$(?![\s\S])/.test(hash)) || !isPositiveCanonicalDecimal(row.open) || !isPositiveCanonicalDecimal(row.high) || !isPositiveCanonicalDecimal(row.low) || !isPositiveCanonicalDecimal(row.close)) return false;
    if (compareCanonicalDecimal(row.low, row.open) > 0 || compareCanonicalDecimal(row.low, row.close) > 0 || compareCanonicalDecimal(row.high, row.open) < 0 || compareCanonicalDecimal(row.high, row.close) < 0) return false;
    previous = row.tradingDate;
  }
  return candles.length ? matchesExactFields(meta.returnedRange, { from: candles[0].tradingDate, to: candles.at(-1).tradingDate }) : meta.returnedRange === null;
}

export type ObservedIndexErrorKind = "invalid" | "missing" | "unavailable" | "timeout" | "network" | "response";
export class ObservedIndexError extends Error { constructor(public readonly kind: ObservedIndexErrorKind) { super(kind); } }
export async function fetchObservedIndexHistory( range: ObservedRange, signal: AbortSignal, request: typeof fetch = fetch, timeoutMs = 10_000): Promise<ObservedIndexHistory> {
  if (!validObservedRange(range)) throw new ObservedIndexError("invalid");
  signal.throwIfAborted();
  const timeout = new AbortController(); const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request(`/api/observed/assets/VNINDEX/history?${new URLSearchParams({ ...range })}`, { signal: AbortSignal.any([signal, timeout.signal]), cache: "no-store", headers: { Accept: "application/json" } });
    if (response.status === 400) throw new ObservedIndexError("invalid");
    if (response.status === 404) throw new ObservedIndexError("missing");
    if (!response.ok) throw new ObservedIndexError("unavailable");
    let body: unknown; try { body = await response.json(); } catch { throw new ObservedIndexError("response"); }
    signal.throwIfAborted(); timeout.signal.throwIfAborted();
    if (!isObservedIndexHistory(body, range)) throw new ObservedIndexError("response");
    return body;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw new ObservedIndexError("timeout");
    if (error instanceof ObservedIndexError) throw error;
    throw new ObservedIndexError("network");
  } finally { clearTimeout(timer); }
}
export function observedIndexErrorMessage(error: unknown): string {
  switch (error instanceof ObservedIndexError ? error.kind : "network") {
    case "invalid": return "Khoảng ngày không hợp lệ. Chênh lệch tối đa 31 ngày (32 ngày lịch).";
    case "missing": return "Dữ liệu đã lưu chưa khả dụng cho VN-Index.";
    case "timeout": return "Tải dữ liệu đã lưu mất nhiều thời gian hơn dự kiến. Vui lòng thử lại.";
    case "response": return "Chưa thể đọc dữ liệu đã lưu: giá hoặc thông tin nguồn không hợp lệ. Vui lòng thử lại.";
    case "unavailable": return "Dữ liệu đã lưu tạm thời chưa sẵn sàng. Vui lòng thử lại.";
    default: return "Không thể kết nối để tải dữ liệu đã lưu. Kiểm tra kết nối và thử lại.";
  }
}
export { sampleRange };
