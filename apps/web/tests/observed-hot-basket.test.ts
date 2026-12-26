import assert from "node:assert/strict";
import test from "node:test";
import { observedChart, type ObservedLatestBatch } from "../src/observed-detail.js";
import { hotBasketRows } from "../src/observed-hot-basket.js";
import { closingChart } from "../src/stock-detail.js";
import { HOT_BASKET_EQUITY_SYMBOLS } from "../src/symbol-registry.js";

const item = (symbol: string, stored: boolean, previousClose?: string) => ({
  symbol,
  asset: null,
  candle: stored ? { tradingDate: "2026-10-02", close: "70500.00" } : null,
  previousCandle: stored && previousClose ? { tradingDate: "2026-10-01", close: previousClose } : null,
});
const batch = (items: ReturnType<typeof item>[]) => ({ data: { dataset: null, items } }) as unknown as ObservedLatestBatch;

test("HOT_BASKET_EQUITY_SYMBOLS has the 30 VN30 equities and excludes VNINDEX", () => {
  assert.equal(HOT_BASKET_EQUITY_SYMBOLS.length, 30);
  assert.equal(HOT_BASKET_EQUITY_SYMBOLS.includes("VNINDEX"), false);
  assert.equal(new Set(HOT_BASKET_EQUITY_SYMBOLS).size, 30);
});

test("hotBasketRows lists stored symbols first (A-Z) then uncollected (A-Z) and supports the stored filter", () => {
  const input = batch([item("VCB", false), item("FPT", true, "70000"), item("ACB", false), item("HPG", true)]);
  const all = hotBasketRows(input);
  assert.deepEqual(all.rows.map(row => row.symbol), ["FPT", "HPG", "ACB", "VCB"]);
  assert.equal(all.rows[0]?.previousCandle?.close, "70000");
  assert.equal(all.rows[1]?.previousCandle, null);
  assert.deepEqual([all.stored, all.total], [2, 4]);
  assert.deepEqual(hotBasketRows(input, "stored").rows.map(row => row.symbol), ["FPT", "HPG"]);
  assert.equal(hotBasketRows(batch([item("ACB", false)])).stored, 0);
});

test("chart helpers accept index rows, keep gap breaks, and hide indistinguishable decimal strings", () => {
  const rows = [{ tradingDate: "2026-10-28", close: "1300.10" }, { tradingDate: "2026-10-29", close: "1310.20" }, { tradingDate: "2026-11-02", close: "1308.30" }];
  const chart = observedChart(rows);
  assert.equal(chart.reliable, true);
  assert.equal(chart.hasGaps, true);
  assert.deepEqual(chart.segments.map(segment => segment.length), [2, 1]);
  assert.equal(observedChart([{ tradingDate: "2026-10-28", close: "1300.1" }, { tradingDate: "2026-10-29", close: "1300.10" }]).reliable, false);
  const fixture = closingChart([{ tradingDate: "2026-09-21", close: 1300 }, { tradingDate: "2026-09-22", close: 1310 }, { tradingDate: "2026-09-25", close: 1308 }]);
  assert.equal(fixture.hasGaps, true);
  assert.deepEqual(fixture.segments.map(segment => segment.length), [2, 1]);
});
