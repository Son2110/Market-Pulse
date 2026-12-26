import type { ObservedCandle, ObservedLatestBatch } from "./observed-detail.js";
import { equityProfile } from "./symbol-registry.js";

export type HotBasketFilter = "all" | "stored";
export interface HotBasketRow { symbol: string; exchange: string; candle: ObservedCandle | null; previousCandle: ObservedCandle | null }

/** Maps a latest batch to table rows: stored symbols first (A–Z), then uncollected symbols (A–Z). */
export function hotBasketRows(batch: ObservedLatestBatch, filter: HotBasketFilter = "all"): { rows: HotBasketRow[]; stored: number; total: number } {
  const all = batch.data.items.map(item => ({ symbol: item.symbol, exchange: equityProfile(item.symbol)?.exchange ?? "", candle: item.candle, previousCandle: item.previousCandle }));
  const stored = all.filter(row => row.candle !== null).sort((a, b) => a.symbol.localeCompare(b.symbol));
  const missing = all.filter(row => row.candle === null).sort((a, b) => a.symbol.localeCompare(b.symbol));
  return { rows: filter === "stored" ? stored : [...stored, ...missing], stored: stored.length, total: all.length };
}
