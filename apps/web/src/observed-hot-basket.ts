import { compareCanonicalDecimal, isPositiveCanonicalDecimal } from "@marketpulse/contracts/validation";
import { observedCloseChange, type ObservedCandle, type ObservedCloseChange, type ObservedLatestBatch } from "./observed-detail.js";
import { equityProfile } from "./symbol-registry.js";

export type HotBasketFilter = "all" | "stored";
export type HotBasketSortKey = "symbol" | "close" | "changePercent" | "volume" | "tradingDate";
export type HotBasketSortDirection = "asc" | "desc";
export type HotBasketMoverTab = "gainers" | "losers" | "volume";

export interface HotBasketSort {
  key: HotBasketSortKey;
  direction: HotBasketSortDirection;
}

export interface HotBasketRow {
  symbol: string;
  exchange: string;
  candle: ObservedCandle | null;
  previousCandle: ObservedCandle | null;
  delta: ObservedCloseChange | null;
}

export interface HotBasketBreadth {
  advancing: number;
  declining: number;
  unchanged: number;
  noChangeData: number;
  uncollected: number;
  stored: number;
  total: number;
  dateRange: { first: string; last: string } | null;
  hasMixedDates: boolean;
}

export interface HotBasketMovers {
  gainers: HotBasketRow[];
  losers: HotBasketRow[];
  volume: HotBasketRow[];
}

export const DEFAULT_HOT_BASKET_SORT: HotBasketSort = { key: "symbol", direction: "asc" };

const bySymbol = (a: HotBasketRow, b: HotBasketRow) => a.symbol.localeCompare(b.symbol);
const hasShareVolume = (row: HotBasketRow): row is HotBasketRow & { candle: ObservedCandle & { volume: number; volumeUnit: "shares" } } =>
  row.candle !== null && row.candle.volume !== null && row.candle.volumeUnit === "shares";

function parsePositiveScaled(value: string): { scaled: bigint; scale: number } | null {
  if (!isPositiveCanonicalDecimal(value)) return null;
  const [whole = "0", frac = ""] = value.split(".");
  return { scaled: BigInt(whole + frac), scale: frac.length };
}

function exactReturnFraction(close: string, previousClose: string): { diff: bigint; prev: bigint } | null {
  const cur = parsePositiveScaled(close);
  const prev = parsePositiveScaled(previousClose);
  if (!cur || !prev) return null;
  const scale = Math.max(cur.scale, prev.scale);
  const curVal = cur.scaled * (10n ** BigInt(scale - cur.scale));
  const prevVal = prev.scaled * (10n ** BigInt(scale - prev.scale));
  return { diff: curVal - prevVal, prev: prevVal };
}

/** Compares two positive close-to-close return ratios using exact BigInt cross-multiplication. */
export function compareExactReturn(
  a: { close: string; previousClose: string },
  b: { close: string; previousClose: string },
): number {
  const fa = exactReturnFraction(a.close, a.previousClose);
  const fb = exactReturnFraction(b.close, b.previousClose);
  if (!fa || !fb) return 0;
  // Denominators are strictly positive, so cross-multiplying preserves exact ordering.
  const left = fa.diff * fb.prev;
  const right = fb.diff * fa.prev;
  return left === right ? 0 : left > right ? 1 : -1;
}

/** Computes the next sort state when a sortable column header is activated. */
export function nextHotBasketSort(current: HotBasketSort, key: HotBasketSortKey): HotBasketSort {
  if (current.key === key) {
    return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  }
  return { key, direction: key === "symbol" ? "asc" : "desc" };
}

function computeDelta(candle: ObservedCandle | null, previousCandle: ObservedCandle | null): ObservedCloseChange | null {
  if (!candle || !previousCandle) return null;
  const basis: string | undefined = candle.adjustmentBasis;
  const prevBasis: string | undefined = previousCandle.adjustmentBasis;
  if (basis === "unknown" || basis === "not_applicable") return null;
  if (prevBasis === "unknown" || prevBasis === "not_applicable") return null;
  if (basis !== undefined && prevBasis !== undefined && basis !== prevBasis) return null;
  return observedCloseChange(candle.close, previousCandle.close);
}

function compareStoredRows(a: HotBasketRow, b: HotBasketRow, sort: HotBasketSort): number {
  const factor = sort.direction === "asc" ? 1 : -1;
  if (sort.key === "symbol") return bySymbol(a, b) * factor;
  if (sort.key === "close") {
    const cmp = compareCanonicalDecimal(a.candle!.close, b.candle!.close);
    return cmp !== 0 ? cmp * factor : bySymbol(a, b);
  }
  if (sort.key === "tradingDate") {
    const cmp = a.candle!.tradingDate.localeCompare(b.candle!.tradingDate);
    return cmp !== 0 ? cmp * factor : bySymbol(a, b);
  }
  if (sort.key === "volume") {
    const aHas = hasShareVolume(a);
    const bHas = hasShareVolume(b);
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (!aHas) return bySymbol(a, b);
    const cmp = a.candle!.volume! - b.candle!.volume!;
    return cmp !== 0 ? cmp * factor : bySymbol(a, b);
  }
  const aHas = a.delta !== null && a.previousCandle !== null;
  const bHas = b.delta !== null && b.previousCandle !== null;
  if (aHas !== bHas) return aHas ? -1 : 1;
  if (!aHas) return bySymbol(a, b);
  const cmp = compareExactReturn(
    { close: a.candle!.close, previousClose: a.previousCandle!.close },
    { close: b.candle!.close, previousClose: b.previousCandle!.close },
  );
  return cmp !== 0 ? cmp * factor : bySymbol(a, b);
}

/** Maps a latest batch to table rows: stored symbols first (sorted, missing metrics last), then uncollected (A–Z). */
export function hotBasketRows(
  batch: ObservedLatestBatch,
  filter: HotBasketFilter = "all",
  sort: HotBasketSort = DEFAULT_HOT_BASKET_SORT,
): { rows: HotBasketRow[]; stored: number; total: number } {
  const all: HotBasketRow[] = batch.data.items.map(item => ({
    symbol: item.symbol,
    exchange: equityProfile(item.symbol)?.exchange ?? "",
    candle: item.candle,
    previousCandle: item.previousCandle,
    delta: computeDelta(item.candle, item.previousCandle),
  }));
  const stored = all.filter(row => row.candle !== null).sort((a, b) => compareStoredRows(a, b, sort));
  const missing = all.filter(row => row.candle === null).sort(bySymbol);
  return { rows: filter === "stored" ? stored : [...stored, ...missing], stored: stored.length, total: all.length };
}

/** Computes honest basket-only breadth counts and checks whether latest stored dates diverge. */
export function hotBasketBreadth(rows: readonly HotBasketRow[]): HotBasketBreadth {
  let advancing = 0;
  let declining = 0;
  let unchanged = 0;
  let noChangeData = 0;
  let uncollected = 0;
  const dates = new Set<string>();
  for (const row of rows) {
    if (!row.candle) {
      uncollected++;
      continue;
    }
    dates.add(row.candle.tradingDate);
    if (!row.delta) noChangeData++;
    else if (row.delta.direction === "up") advancing++;
    else if (row.delta.direction === "down") declining++;
    else unchanged++;
  }
  const sortedDates = [...dates].sort();
  return {
    advancing,
    declining,
    unchanged,
    noChangeData,
    uncollected,
    stored: rows.length - uncollected,
    total: rows.length,
    dateRange: sortedDates.length > 0 ? { first: sortedDates[0]!, last: sortedDates[sortedDates.length - 1]! } : null,
    hasMixedDates: sortedDates.length > 1,
  };
}

/** Computes deterministic top gainers, losers, and share-volume leaders from loaded VN30 rows. */
export function hotBasketMovers(rows: readonly HotBasketRow[], limit = 5): HotBasketMovers {
  const gainers = rows
    .filter(row => row.candle !== null && row.previousCandle !== null && row.delta?.direction === "up")
    .sort((a, b) => compareExactReturn(
      { close: b.candle!.close, previousClose: b.previousCandle!.close },
      { close: a.candle!.close, previousClose: a.previousCandle!.close },
    ) || bySymbol(a, b))
    .slice(0, limit);
  const losers = rows
    .filter(row => row.candle !== null && row.previousCandle !== null && row.delta?.direction === "down")
    .sort((a, b) => compareExactReturn(
      { close: a.candle!.close, previousClose: a.previousCandle!.close },
      { close: b.candle!.close, previousClose: b.previousCandle!.close },
    ) || bySymbol(a, b))
    .slice(0, limit);
  const volume = rows
    .filter(hasShareVolume)
    .sort((a, b) => (b.candle.volume - a.candle.volume) || bySymbol(a, b))
    .slice(0, limit);
  return { gainers, losers, volume };
}
