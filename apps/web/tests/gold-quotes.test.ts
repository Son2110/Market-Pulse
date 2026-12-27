import assert from "node:assert/strict";
import test from "node:test";
import {
  GoldError,
  defaultGoldRange,
  fetchGoldHistory,
  fetchGoldLatest,
  formatGoldProduct,
  formatGoldUnit,
  goldErrorMessage,
  goldHistoryUrl,
  goldLatestUrl,
  isGoldReadResponse,
  validGoldDateRange,
  type GoldQuoteRow,
  type GoldReadResponse,
  type GoldUnit,
} from "../src/gold-quotes.js";

function sampleRow(unit: GoldUnit = "vnd_per_tael", overrides: Partial<GoldQuoteRow> = {}): GoldQuoteRow {
  const dataset = {
    mode: "fixture" as const,
    label: "SYNTHETIC FIXTURE — NOT MARKET DATA" as const,
    freshness: "fixture / unknown" as const,
    timezone: "Asia/Ho_Chi_Minh" as const,
  };
  return {
    assetId: "a".repeat(64),
    snapshotId: "b".repeat(64),
    provider: "marketpulse-fixture",
    brand: "SJC",
    product: "gold_bar_sjc",
    purity: "999.9",
    region: "TP.HCM",
    requestedRegion: "TP.HCM",
    quotes: {
      buy: unit === "vnd_per_chi" ? "8150000" : "81500000",
      sell: unit === "vnd_per_chi" ? "8350000" : "83500000",
      spread: unit === "vnd_per_chi" ? "200000" : "2000000",
      currency: "VND",
      unit,
    },
    time: {
      sourceAsOf: "2026-09-25T14:30:00+07:00",
      collectedAt: "2026-09-25T14:35:00+07:00",
      referenceDate: "2026-09-25",
      referenceDateType: "source_date",
      timezone: "Asia/Ho_Chi_Minh",
    },
    qualityFlags: {
      sourceTimestampStatus: "verified",
      regionStatus: "verified",
      priceIntegrity: "valid",
    },
    provenance: {
      provider: "marketpulse-fixture",
      originalBuy: "81500000",
      originalSell: "83500000",
      originalUnit: "vnd_per_tael",
      conversionFactor: "1",
      sourceUrl: null,
      adapterVersion: "1.0.0",
      schemaVersion: "1.0.0",
    },
    dataset,
    ...overrides,
  };
}

function sampleResponse(unit: GoldUnit = "vnd_per_tael", rows: GoldQuoteRow[] = [sampleRow(unit)]): GoldReadResponse {
  return {
    data: rows,
    metadata: {
      status: rows.length > 0 ? "available" : "no_data",
      count: rows.length,
      page: 1,
      limit: 100,
      totalRecords: rows.length,
      totalPages: rows.length > 0 ? 1 : 0,
      hasMore: false,
      dataset: {
        mode: "fixture",
        label: "SYNTHETIC FIXTURE — NOT MARKET DATA",
        freshness: "fixture / unknown",
        timezone: "Asia/Ho_Chi_Minh",
      },
      freshness: "fixture / unknown",
      completeness: "unknown",
      unit,
      presentationConversionFactor: unit === "vnd_per_chi" ? "0.1" : "1",
      selectionSemantics: "stored_latest_verified_source_then_source_as_of_then_collected_at_then_content_digest",
      consistency: "eventual_per_record_projections_non_atomic_no_read_repair",
    },
  };
}

test("gold URL builders encode query parameters and omit null region", () => {
  assert.equal(goldLatestUrl(), "/api/gold/quotes/latest?provider=marketpulse-fixture");
  assert.equal(
    goldLatestUrl({ product: "gold_bar_sjc", unit: "vnd_per_chi" }),
    "/api/gold/quotes/latest?provider=marketpulse-fixture&product=gold_bar_sjc&unit=vnd_per_chi",
  );
  const noRegion = goldHistoryUrl({
    product: "plain_ring_9999",
    brand: "PNJ",
    purity: "999.9",
    region: null,
    from: "2026-09-11",
    to: "2026-09-25",
    unit: "vnd_per_tael",
  });
  assert.equal(noRegion.includes("region="), false);
  const withRegion = goldHistoryUrl({
    product: "gold_bar_sjc",
    brand: "SJC",
    purity: "999.9",
    region: "TP.HCM",
    from: "2026-09-11",
    to: "2026-09-25",
    unit: "vnd_per_chi",
  });
  assert.equal(withRegion.includes("region=TP.HCM"), true);
  assert.equal(formatGoldProduct("gold_bar_sjc", "SJC"), "Vàng miếng SJC");
  assert.equal(formatGoldUnit("vnd_per_chi"), "VND / chỉ");
});

test("gold date range validation enforces inclusive 32-calendar-day limit", () => {
  assert.equal(validGoldDateRange("2026-09-01", "2026-10-02"), true);
  assert.equal(validGoldDateRange("2026-09-01", "2026-10-03"), false);
  assert.equal(validGoldDateRange("2026-09-25", "2026-09-24"), false);
  assert.equal(validGoldDateRange("2026-02-30", "2026-03-01"), false);
  assert.deepEqual(defaultGoldRange("2026-09-25"), { from: "2026-09-11", to: "2026-09-25" });
});

test("isGoldReadResponse validates dataset provenance, unit factor, and strips contentDigest", () => {
  assert.equal(isGoldReadResponse(sampleResponse("vnd_per_tael"), "vnd_per_tael"), true);
  assert.equal(isGoldReadResponse(sampleResponse("vnd_per_chi"), "vnd_per_chi"), true);
  assert.equal(isGoldReadResponse(sampleResponse("vnd_per_tael", []), "vnd_per_tael"), true);

  // Wrong unit / conversion factor mismatch rejected.
  assert.equal(isGoldReadResponse(sampleResponse("vnd_per_tael"), "vnd_per_chi"), false);
  // Leaked contentDigest rejected.
  const leaked = sampleResponse("vnd_per_tael", [{ ...sampleRow("vnd_per_tael"), contentDigest: "c".repeat(64) } as GoldQuoteRow]);
  assert.equal(isGoldReadResponse(leaked, "vnd_per_tael"), false);
  // Wrong dataset label rejected.
  const badMeta = sampleResponse("vnd_per_tael");
  badMeta.metadata.dataset = { ...badMeta.metadata.dataset, label: "REAL" as "SYNTHETIC FIXTURE — NOT MARKET DATA" };
  assert.equal(isGoldReadResponse(badMeta, "vnd_per_tael"), false);
});

test("fetchGoldLatest and fetchGoldHistory classify 404/400/503/invalid errors cleanly", async () => {
  const signal = new AbortController().signal;
  await assert.rejects(
    fetchGoldLatest({}, signal, async () => new Response("", { status: 404 })),
    (err: unknown) => err instanceof GoldError && err.kind === "disabled",
  );
  await assert.rejects(
    fetchGoldHistory(
      { product: "gold_bar_sjc", brand: "SJC", purity: "999.9", region: null, from: "2026-09-01", to: "2026-09-10", unit: "vnd_per_tael" },
      signal,
      async () => new Response("", { status: 404 }),
    ),
    (err: unknown) => err instanceof GoldError && err.kind === "not_found",
  );
  await assert.rejects(
    fetchGoldLatest({}, signal, async () => new Response("", { status: 503 })),
    (err: unknown) => err instanceof GoldError && err.kind === "unavailable",
  );
  await assert.rejects(
    fetchGoldHistory(
      { product: "gold_bar_sjc", brand: "SJC", purity: "999.9", region: null, from: "2026-09-01", to: "2026-10-10", unit: "vnd_per_tael" },
      signal,
    ),
    (err: unknown) => err instanceof GoldError && err.kind === "invalid",
  );
  assert.match(goldErrorMessage(new GoldError("disabled")), /GOLD_READS_ENABLED=true/u);
});
