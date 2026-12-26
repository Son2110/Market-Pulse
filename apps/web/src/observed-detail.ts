import {
  OBSERVED_CANDLE_KEYS,
  OBSERVED_DATASET,
  isValidObservedSource,
  validObservedRange,
  type ObservedCandle,
  type ObservedEquityAsset,
  type ObservedHistory,
  type ObservedLatestBatch,
  type ObservedLatestWindow,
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
  observedCloseChange,
  type ObservedCloseChange,
} from "@marketpulse/contracts/validation";
import { DEFAULT_MARKET_SOURCE, type MarketSource } from "./market-source.js";
import { queryError, searchHref, searchRootHref, type SearchSource } from "./stock-search.js";
import { DEFAULT_SYMBOL_REGISTRY, equityProfile, observedEquityAsset, type SymbolRegistry } from "./symbol-registry.js";

export const sampleRange = { from: "2026-09-28", to: "2026-10-07" };
export {
  observedCloseChange,
  validObservedRange,
  type ObservedCandle,
  type ObservedCloseChange,
  type ObservedHistory,
  type ObservedLatestBatch,
  type ObservedLatestWindow,
  type ObservedRange,
};
const volumeFormatter = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });
/** Formats observed equity share volume, keeping missing values explicit instead of coercing to zero. */
export function formatObservedVolume(volume: number | null, volumeUnit: "shares" | "not_available", withUnit = false): string {
  if (volume === null || volumeUnit !== "shares") return "Không có dữ liệu";
  const formatted = volumeFormatter.format(volume);
  return withUnit ? `${formatted} cổ phiếu` : formatted;
}
export const validObservedDate = isValidCalendarDate;
export const compareDecimal = compareCanonicalDecimal;
export type DetailMode = { kind: "fixture" } | { kind: "observed"; range: ObservedRange } | { kind: "latest" } | { kind: "invalid"; message: string };
export function validatedSearch(search: string): string | null {
  const parameters = new URLSearchParams(search);
  const value = parameters.get("search");
  return parameters.getAll("search").length === 1 && value && !queryError(value) ? value : null;
}
export function validatedSearchSource(search: string, defaultSource: SearchSource = DEFAULT_MARKET_SOURCE): SearchSource {
  const parameters = new URLSearchParams(search);
  const values = parameters.getAll("searchSource");
  if (values.length !== 1) return defaultSource;
  return values[0] === "observed" || values[0] === "fixture" ? values[0] : defaultSource;
}
export function searchReturnHref(search: string, defaultSource: SearchSource = DEFAULT_MARKET_SOURCE): string {
  const query = validatedSearch(search);
  const source = validatedSearchSource(search, defaultSource);
  return query ? searchHref(query, source, defaultSource) : searchRootHref(source, defaultSource);
}
/** Resolves the stock detail page mode from URL query parameters and the requested symbol. */
export function detailMode(
  search: string,
  symbol: string | null,
  registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
  defaultSource: MarketSource = DEFAULT_MARKET_SOURCE,
): DetailMode {
  const parameters = new URLSearchParams(search);
  const invalid: DetailMode = { kind: "invalid", message: "Nguồn hoặc khoảng ngày không hợp lệ. Chọn một nguồn và hai ngày hợp lệ, chênh lệch tối đa 31 ngày (32 ngày lịch)." };
  if (parameters.getAll("searchSource").length > 1 || (parameters.has("searchSource") && !["fixture", "observed"].includes(parameters.get("searchSource")!))) return invalid;
  if (["source", "from", "to", "window"].some(key => parameters.getAll(key).length > 1)) return invalid;
  const source = parameters.get("source");
  if (source === "fixture" || (source === null && defaultSource === "fixture")) {
    return parameters.has("from") || parameters.has("to") || parameters.has("window") ? invalid : { kind: "fixture" };
  }
  if (source !== null && source !== "observed") return invalid;
  if (!symbol || !equityProfile(symbol, registry)) return { kind: "invalid", message: "Mã cổ phiếu chưa nằm trong danh mục dữ liệu đã lưu được hỗ trợ." };
  if ([...parameters.keys()].some(key => !["source", "from", "to", "window", "search", "searchSource"].includes(key))) return invalid;
  if (parameters.has("window")) return parameters.get("window") === "latest" && !parameters.has("from") && !parameters.has("to") ? { kind: "latest" } : invalid;
  if (source === null && !parameters.has("from") && !parameters.has("to")) return { kind: "latest" };
  const range = { from: parameters.get("from") ?? "", to: parameters.get("to") ?? "" };
  return validObservedRange(range) ? { kind: "observed", range } : invalid;
}
/** Builds a stock detail URL, preserving explicit source when overriding defaultSource. */
export function detailHref(
  symbol: string,
  source: "fixture" | "observed",
  search: string | null,
  range?: ObservedRange,
  searchOrigin: SearchSource = "fixture",
  defaultSource: MarketSource = DEFAULT_MARKET_SOURCE,
): string {
  const parameters = new URLSearchParams();
  if (source === "observed") {
    parameters.set("source", source);
    if (range) { parameters.set("from", range.from); parameters.set("to", range.to); }
    else parameters.set("window", "latest");
  } else if (defaultSource === "observed") {
    parameters.set("source", "fixture");
  }
  if (search) parameters.set("search", search);
  if (searchOrigin === "observed" || defaultSource === "observed") parameters.set("searchSource", searchOrigin);
  return `/stocks/${encodeURIComponent(symbol)}${parameters.size ? `?${parameters}` : ""}`;
}

/** Validates the latest-window response payload for a registered equity symbol. */
export function isObservedLatestWindow(value: unknown, symbol = "FPT", registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): value is ObservedLatestWindow {
  const profileItem = equityProfile(symbol, registry);
  if (!profileItem) return false;
  const asset = observedEquityAsset(profileItem);
  if (!hasExactKeys(value, ["data", "meta"]) || !hasExactKeys(value.data, ["dataset", "asset"]) || !matchesExactFields(value.data.asset, asset) || !matchesExactFields(value.data.dataset, OBSERVED_DATASET as unknown as Record<string, unknown>)
    || !hasExactKeys(value.meta, ["status", "provider", "interval", "latestTradingDate", "range", "calendarDays", "sourceAsOf", "freshness", "completeness", "selectionSemantics"])) return false;
  const meta = value.meta;
  if (meta.provider !== "KBS" || meta.interval !== "1d" || meta.calendarDays !== 30 || meta.sourceAsOf !== null || meta.freshness !== "unknown"
    || meta.completeness !== "unknown" || meta.selectionSemantics !== "max_stored_trading_date") return false;
  if (meta.status === "no_data") return meta.range === null && meta.latestTradingDate === null;
  if (meta.status !== "available" || !validObservedDate(meta.latestTradingDate)) return false;
  const from = new Date(Math.max(Date.parse("0001-01-01"), Date.parse(meta.latestTradingDate) - 29 * 86400_000)).toISOString().slice(0, 10);
  return matchesExactFields(meta.range, { from, to: meta.latestTradingDate });
}

/** Fetches and validates the latest 30-calendar-day window for a registered equity symbol. */
export async function fetchObservedLatestWindow(signal: AbortSignal, request: typeof fetch = fetch, timeoutMs = 10_000, symbol = "FPT", registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): Promise<ObservedLatestWindow> {
  if (!equityProfile(symbol, registry)) throw new ObservedError("invalid");
  const timeout = new AbortController(); const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request(`/api/observed/assets/${encodeURIComponent(symbol)}/latest-window`, { signal: AbortSignal.any([signal, timeout.signal]), cache: "no-store", headers: { Accept: "application/json" } });
    if (response.status === 400) throw new ObservedError("invalid");
    if (response.status === 404) throw new ObservedError("missing");
    if (!response.ok) throw new ObservedError("unavailable");
    let body: unknown; try { body = await response.json(); } catch { throw new ObservedError("response"); }
    if (!isObservedLatestWindow(body, symbol, registry)) throw new ObservedError("response");
    return body;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw new ObservedError("timeout");
    if (error instanceof ObservedError) throw error;
    throw new ObservedError("network");
  } finally { clearTimeout(timer); }
}
function isValidObservedCandleRow(row: unknown, asset: ObservedEquityAsset): row is ObservedCandle {
  if (
    !hasExactKeys(row, OBSERVED_CANDLE_KEYS)
    || !["assetId", "currency", "unit", "timezone"].every(key => row[key] === asset[key as keyof typeof asset])
    || row.interval !== "1d"
    || row.adjustmentBasis !== "total_return_adjusted"
    || !(
      (row.volume === null && row.volumeUnit === "not_available")
      || (typeof row.volume === "number" && Number.isSafeInteger(row.volume) && row.volume >= 0 && row.volumeUnit === "shares")
    )
    || row.sourceAsOf !== null
    || row.timeProvenance !== "provider_naive_calendar_label"
    || !isValidObservedSource(row.source)
    || !validObservedDate(row.tradingDate)
    || typeof row.providerTimeLabel !== "string"
    || row.providerTimeLabel.length > 26
    || !isValidProviderClock(row.providerTimeLabel)
    || row.providerTimeLabel.slice(0, 10) !== row.tradingDate
    || !isValidCollectedTimestamp(row.collectedAt)
    || ![row.barId, row.contentDigest].every(hash => typeof hash === "string" && /^[a-f0-9]{64}$(?![\s\S])/.test(hash))
    || !isPositiveCanonicalDecimal(row.open)
    || !isPositiveCanonicalDecimal(row.high)
    || !isPositiveCanonicalDecimal(row.low)
    || !isPositiveCanonicalDecimal(row.close)
  ) {
    return false;
  }
  return !(compareDecimal(row.low, row.open) > 0 || compareDecimal(row.low, row.close) > 0 || compareDecimal(row.high, row.open) < 0 || compareDecimal(row.high, row.close) < 0);
}

/** Validates an observed daily candle history response against the requested range and equity symbol profile. */
export function isObservedHistory(value: unknown, range: ObservedRange, symbol = "FPT", registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): value is ObservedHistory {
  const profileItem = equityProfile(symbol, registry);
  if (!profileItem) return false;
  const asset = observedEquityAsset(profileItem);
  if (!validObservedRange(range) || !hasExactKeys(value, ["data", "meta"]) || !hasExactKeys(value.data, ["dataset", "asset", "candles"]) || !matchesExactFields(value.data.asset, asset) || !matchesExactFields(value.data.dataset, OBSERVED_DATASET as unknown as Record<string, unknown>)
    || !Array.isArray(value.data.candles) || value.data.candles.length > 32 || !hasExactKeys(value.meta, ["status", "provider", "interval", "requestedRange", "returnedRange", "sourceAsOf", "completeness", "selectionSemantics"])) return false;
  const { candles } = value.data; const meta = value.meta;
  if (meta.provider !== "KBS" || meta.interval !== "1d" || meta.sourceAsOf !== null || meta.completeness !== "unknown" || meta.selectionSemantics !== "per_bar_max_collected_at_utc_microseconds_then_content_digest"
    || !matchesExactFields(meta.requestedRange, { ...range }) || meta.status !== (candles.length ? "available" : "no_data")) return false;
  let previous = "";
  for (const row of candles) {
    if (!isValidObservedCandleRow(row, asset) || row.tradingDate < range.from || row.tradingDate > range.to || row.tradingDate <= previous) return false;
    previous = row.tradingDate;
  }
  return candles.length ? matchesExactFields(meta.returnedRange, { from: candles[0].tradingDate, to: candles.at(-1).tradingDate }) : meta.returnedRange === null;
}

/** Validates a batch latest observed candle response against the requested equity symbols. */
export function isObservedLatestBatch(value: unknown, symbols: readonly string[], registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): value is ObservedLatestBatch {
  if (symbols.length < 1 || symbols.length > 33 || new Set(symbols).size !== symbols.length) return false;
  const profiles = symbols.map(symbol => equityProfile(symbol, registry));
  if (profiles.some(profileItem => !profileItem)) return false;
  if (!hasExactKeys(value, ["data", "meta"]) || !hasExactKeys(value.data, ["dataset", "items"])
    || !hasExactKeys(value.meta, ["status", "provider", "interval", "requestedSymbols", "sourceAsOf", "freshness", "completeness", "selectionSemantics"])) return false;
  const { data, meta } = value;
  if (meta.provider !== "KBS" || meta.interval !== "1d" || meta.sourceAsOf !== null || meta.freshness !== "unknown"
    || meta.completeness !== "unknown" || meta.selectionSemantics !== "per_symbol_max_stored_trading_date") return false;
  const requestedSymbols = meta.requestedSymbols;
  if (!Array.isArray(requestedSymbols) || requestedSymbols.length !== symbols.length || !symbols.every((symbol, index) => requestedSymbols[index] === symbol)) return false;
  if (!Array.isArray(data.items) || data.items.length !== symbols.length) return false;
  let hasAsset = false;
  let hasCandle = false;
  for (let index = 0; index < symbols.length; index++) {
    const item = data.items[index];
    const symbol = symbols[index]!;
    const expectedAsset = observedEquityAsset(profiles[index]!);
    if (!hasExactKeys(item, ["symbol", "asset", "candle", "previousCandle"]) || item.symbol !== symbol) return false;
    if (item.asset === null) {
      if (item.candle !== null || item.previousCandle !== null) return false;
      continue;
    }
    if (!matchesExactFields(item.asset, expectedAsset)) return false;
    hasAsset = true;
    if (item.candle === null) {
      if (item.previousCandle !== null) return false;
      continue;
    }
    if (!isValidObservedCandleRow(item.candle, expectedAsset)) return false;
    if (item.previousCandle !== null) {
      if (!isValidObservedCandleRow(item.previousCandle, expectedAsset) || item.previousCandle.tradingDate >= item.candle.tradingDate) return false;
    }
    hasCandle = true;
  }
  if (hasAsset ? !matchesExactFields(data.dataset, OBSERVED_DATASET as unknown as Record<string, unknown>) : data.dataset !== null) return false;
  return meta.status === (hasCandle ? "available" : "no_data");
}

/** Fetches and validates the latest stored observed candle for a batch of registered equity symbols. */
export async function fetchObservedLatestBatch(
  symbols: readonly string[],
  signal: AbortSignal,
  request: typeof fetch = fetch,
  timeoutMs = 10_000,
  registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
): Promise<ObservedLatestBatch> {
  if (symbols.length < 1 || symbols.length > 33 || new Set(symbols).size !== symbols.length || symbols.some(symbol => !equityProfile(symbol, registry))) {
    throw new ObservedError("invalid");
  }
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request(`/api/observed/assets/latest?symbols=${encodeURIComponent(symbols.join(","))}`, {
      signal: AbortSignal.any([signal, timeout.signal]),
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (response.status === 400) throw new ObservedError("invalid");
    if (response.status === 404) throw new ObservedError("missing");
    if (!response.ok) throw new ObservedError("unavailable");
    let body: unknown;
    try { body = await response.json(); } catch { throw new ObservedError("response"); }
    if (!isObservedLatestBatch(body, symbols, registry)) throw new ObservedError("response");
    return body;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw new ObservedError("timeout");
    if (error instanceof ObservedError) throw error;
    throw new ObservedError("network");
  } finally {
    clearTimeout(timer);
  }
}

/** Builds approximate chart geometry for any rows with a trading date and an exact decimal-string close. */
export function observedChart<T extends { tradingDate: string; close: string }>(candles: T[], width = 720) {
  const empty = { points: [] as { candle: T; x: number; y: number }[], segments: [] as { candle: T; x: number; y: number }[][], reliable: true, hasGaps: false };
  if (!candles.length) return empty;
  // Floating point is used only for approximate geometry; all displayed prices stay strings.
  const prices = candles.map(row => Number(row.close));
  const unique = new Map<number, string>();
  for (let i = 0; i < prices.length; i++) {
    if (!Number.isFinite(prices[i]) || prices[i] <= 0 || (unique.has(prices[i]) && unique.get(prices[i]) !== candles[i].close)) return { ...empty, reliable: false };
    unique.set(prices[i], candles[i].close);
  }
  const min = Math.min(...prices); const max = Math.max(...prices); const span = max - min;
  const padding = Math.max(span * .15, max * .002);
  const bottom = min - padding; const top = max + padding;
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || !Number.isFinite(top - bottom) || top <= bottom) return { ...empty, reliable: false };
  const dates = candles.map(row => Date.parse(row.tradingDate)); const dateSpan = dates.at(-1)! - dates[0];
  const points = candles.map((candle, index) => ({ candle, x: dateSpan ? 32 + (dates[index] - dates[0]) / dateSpan * (width - 64) : width / 2, y: 215 - (prices[index] - bottom) / (top - bottom) * 180 }));
  const positions = new Map<number, string>();
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || (positions.has(point.y) && positions.get(point.y) !== point.candle.close)) return { ...empty, reliable: false };
    positions.set(point.y, point.candle.close);
  }
  const segments: typeof points[] = []; let hasGaps = false;
  points.forEach((point, index) => {
    if (!index || dates[index] - dates[index - 1] > 86400_000) { segments.push([]); if (index) hasGaps = true; }
    segments.at(-1)!.push(point);
  });
  return { points, segments, reliable: true, hasGaps };
}
export type ObservedErrorKind = "invalid" | "missing" | "unavailable" | "timeout" | "network" | "response";
export class ObservedError extends Error { constructor(public readonly kind: ObservedErrorKind) { super(kind); } }
/** Fetches and validates observed daily candle history for a registered equity symbol over a bounded range. */
export async function fetchObservedHistory(symbol: string, range: ObservedRange, signal: AbortSignal, request: typeof fetch = fetch, timeoutMs = 10_000, registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): Promise<ObservedHistory> {
  if (!equityProfile(symbol, registry) || !validObservedRange(range)) throw new ObservedError("invalid");
  const timeout = new AbortController(); const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request(`/api/observed/assets/${encodeURIComponent(symbol)}/history?${new URLSearchParams({ ...range })}`, { signal: AbortSignal.any([signal, timeout.signal]), cache: "no-store", headers: { Accept: "application/json" } });
    if (response.status === 400) throw new ObservedError("invalid");
    if (response.status === 404) throw new ObservedError("missing");
    if (!response.ok) throw new ObservedError("unavailable");
    let body: unknown; try { body = await response.json(); } catch { throw new ObservedError("response"); }
    if (!isObservedHistory(body, range, symbol, registry)) throw new ObservedError("response");
    return body;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw new ObservedError("timeout");
    if (error instanceof ObservedError) throw error;
    throw new ObservedError("network");
  } finally { clearTimeout(timer); }
}
export function observedErrorMessage(error: unknown): string {
  switch (error instanceof ObservedError ? error.kind : "network") {
    case "invalid": return "Mã hoặc khoảng ngày không hợp lệ. Chênh lệch tối đa 31 ngày (32 ngày lịch).";
    case "missing": return "Dữ liệu đã lưu chưa khả dụng cho mã này.";
    case "timeout": return "Tải dữ liệu đã lưu mất nhiều thời gian hơn dự kiến. Vui lòng thử lại.";
    case "response": return "Chưa thể đọc dữ liệu đã lưu: giá hoặc thông tin nguồn không hợp lệ. Vui lòng thử lại.";
    case "unavailable": return "Dữ liệu đã lưu tạm thời chưa sẵn sàng. Vui lòng thử lại.";
    default: return "Không thể kết nối để tải dữ liệu đã lưu. Kiểm tra kết nối và thử lại.";
  }
}
