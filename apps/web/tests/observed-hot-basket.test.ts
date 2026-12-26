import assert from "node:assert/strict";
import test from "node:test";
import { observedChart, type ObservedLatestBatch } from "../src/observed-detail.js";
import {
  DEFAULT_HOT_BASKET_SORT,
  compareExactReturn,
  hotBasketBreadth,
  hotBasketMovers,
  hotBasketRows,
  nextHotBasketSort,
} from "../src/observed-hot-basket.js";
import { closingChart } from "../src/stock-detail.js";
import { HOT_BASKET_EQUITY_SYMBOLS } from "../src/symbol-registry.js";

const item = (symbol: string, stored: boolean, previousClose?: string) => ({
  symbol,
  asset: null,
  candle: stored ? { tradingDate: "2026-10-02", close: "70500.00" } : null,
  previousCandle: stored && previousClose ? { tradingDate: "2026-10-01", close: previousClose } : null,
});
const richItem = (
  symbol: string,
  opts: {
    date?: string;
    close: string;
    prevClose?: string | null;
    volume?: number | null;
    volumeUnit?: "shares" | "not_available";
    adjustmentBasis?: string;
  },
) => ({
  symbol,
  asset: null,
  candle: {
    tradingDate: opts.date ?? "2026-11-02",
    close: opts.close,
    volume: opts.volume === undefined ? null : opts.volume,
    volumeUnit: opts.volumeUnit ?? (opts.volume === null || opts.volume === undefined ? "not_available" : "shares"),
    adjustmentBasis: opts.adjustmentBasis ?? "total_return_adjusted",
  },
  previousCandle: opts.prevClose ? { tradingDate: "2026-10-30", close: opts.prevClose } : null,
});
const batch = (items: (ReturnType<typeof item> | ReturnType<typeof richItem>)[]) => ({ data: { dataset: null, items } }) as unknown as ObservedLatestBatch;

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

test("hotBasketBreadth counts advancing/declining/unchanged/missing and detects mixed dates", () => {
  const singleDate = hotBasketRows(batch([
    richItem("FPT", { close: "101", prevClose: "100" }),
    richItem("HPG", { close: "98", prevClose: "100" }),
    richItem("VCB", { close: "90", prevClose: "90" }),
    richItem("ACB", { close: "25", prevClose: null }),
    richItem("MBB", { close: "20", prevClose: "19", adjustmentBasis: "unknown" }),
    item("BID", false),
  ]));
  assert.deepEqual(hotBasketBreadth(singleDate.rows), {
    advancing: 1,
    declining: 1,
    unchanged: 1,
    noChangeData: 2,
    uncollected: 1,
    stored: 5,
    total: 6,
    dateRange: { first: "2026-11-02", last: "2026-11-02" },
    hasMixedDates: false,
  });

  const mixed = hotBasketRows(batch([
    richItem("FPT", { date: "2026-11-02", close: "101", prevClose: "100" }),
    richItem("HPG", { date: "2026-10-30", close: "98", prevClose: "100" }),
  ]));
  assert.deepEqual(hotBasketBreadth(mixed.rows).dateRange, { first: "2026-10-30", last: "2026-11-02" });
  assert.equal(hotBasketBreadth(mixed.rows).hasMixedDates, true);
});

test("compareExactReturn and hotBasketMovers rank deterministically with exact BigInt math", () => {
  assert.equal(
    compareExactReturn(
      { close: "100.000000000000000002", previousClose: "100" },
      { close: "100.000000000000000001", previousClose: "100" },
    ),
    1,
  );
  const input = hotBasketRows(batch([
    richItem("MBB", { close: "100.000000000000000001", prevClose: "100", volume: 500 }),
    richItem("ACB", { close: "100.000000000000000002", prevClose: "100", volume: 500 }),
    richItem("FPT", { close: "105", prevClose: "100", volume: 1000 }),
    richItem("VCB", { close: "105", prevClose: "100", volume: 1000 }),
    richItem("TCB", { close: "103", prevClose: "100", volume: 800 }),
    richItem("SSI", { close: "102", prevClose: "100", volume: 700 }),
    richItem("STB", { close: "101", prevClose: "100", volume: 600 }),
    richItem("HPG", { close: "95", prevClose: "100", volume: 2000 }),
    richItem("VHM", { close: "98", prevClose: "100", volume: null }),
    richItem("VIC", { close: "40", prevClose: "40", volume: 300 }),
    richItem("GAS", { close: "70", prevClose: "60", adjustmentBasis: "not_applicable", volume: null }),
    item("BID", false),
  ]));
  const movers = hotBasketMovers(input.rows, 5);
  assert.deepEqual(movers.gainers.map(row => row.symbol), ["FPT", "VCB", "TCB", "SSI", "STB"]);
  assert.deepEqual(movers.losers.map(row => row.symbol), ["HPG", "VHM"]);
  assert.deepEqual(movers.volume.map(row => row.symbol), ["HPG", "FPT", "VCB", "TCB", "SSI"]);
  assert.equal(hotBasketMovers(input.rows, 2).gainers.length, 2);
});

test("hotBasketRows sorts all 5 keys in both directions with missing metrics and uncollected rows always last", () => {
  const input = batch([
    richItem("FPT", { date: "2026-11-02", close: "100.2", prevClose: "100", volume: 1000 }),
    richItem("HPG", { date: "2026-10-30", close: "25.5", prevClose: "26", volume: 5000 }),
    richItem("VCB", { date: "2026-11-01", close: "100.15", prevClose: null, volume: null }),
    richItem("ACB", { date: "2026-11-02", close: "9.99", prevClose: "9.99", volume: 500 }),
    item("MBB", false),
    item("BID", false),
  ]);
  assert.deepEqual(hotBasketRows(input, "all", DEFAULT_HOT_BASKET_SORT).rows.map(r => r.symbol), ["ACB", "FPT", "HPG", "VCB", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "symbol", direction: "desc" }).rows.map(r => r.symbol), ["VCB", "HPG", "FPT", "ACB", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "close", direction: "desc" }).rows.map(r => r.symbol), ["FPT", "VCB", "HPG", "ACB", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "close", direction: "asc" }).rows.map(r => r.symbol), ["ACB", "HPG", "VCB", "FPT", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "changePercent", direction: "desc" }).rows.map(r => r.symbol), ["FPT", "ACB", "HPG", "VCB", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "changePercent", direction: "asc" }).rows.map(r => r.symbol), ["HPG", "ACB", "FPT", "VCB", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "volume", direction: "desc" }).rows.map(r => r.symbol), ["HPG", "FPT", "ACB", "VCB", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "volume", direction: "asc" }).rows.map(r => r.symbol), ["ACB", "FPT", "HPG", "VCB", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "tradingDate", direction: "desc" }).rows.map(r => r.symbol), ["ACB", "FPT", "VCB", "HPG", "BID", "MBB"]);
  assert.deepEqual(hotBasketRows(input, "all", { key: "tradingDate", direction: "asc" }).rows.map(r => r.symbol), ["HPG", "VCB", "ACB", "FPT", "BID", "MBB"]);

  assert.deepEqual(nextHotBasketSort(DEFAULT_HOT_BASKET_SORT, "symbol"), { key: "symbol", direction: "desc" });
  assert.deepEqual(nextHotBasketSort(DEFAULT_HOT_BASKET_SORT, "volume"), { key: "volume", direction: "desc" });
  assert.deepEqual(nextHotBasketSort({ key: "volume", direction: "desc" }, "volume"), { key: "volume", direction: "asc" });
  assert.deepEqual(nextHotBasketSort({ key: "volume", direction: "asc" }, "symbol"), { key: "symbol", direction: "asc" });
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
