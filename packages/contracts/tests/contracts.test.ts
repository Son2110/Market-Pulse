import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareCanonicalDecimal,
  createSymbolRegistry,
  equityProfile,
  isPositiveCanonicalDecimal,
  isSemver,
  isValidCalendarDate,
  isValidCollectedTimestamp,
  isValidObservedSource,
  isValidProviderClock,
  observedCloseChange,
  observedEquityAsset,
  validObservedRange,
} from "../src/index.js";

describe("@marketpulse/contracts", () => {
  it("validates symbol registry, equityProfile, and observedEquityAsset", () => {
    const registry = createSymbolRegistry({
      version: 1,
      symbols: [
        { symbol: "FPT", assetType: "equity", exchange: "HOSE", hotBasket: true },
        { symbol: "VNINDEX", assetType: "index", exchange: "INDEX", hotBasket: true },
      ],
    });
    const fpt = equityProfile("FPT", registry);
    assert.ok(fpt);
    assert.equal(fpt.assetId, "VN:HOSE:FPT");
    assert.equal(fpt.adjustmentBasis, "total_return_adjusted");
    assert.equal(equityProfile("VNINDEX", registry), null);
    assert.deepEqual(observedEquityAsset(fpt), {
      assetId: "VN:HOSE:FPT",
      symbol: "FPT",
      assetType: "equity",
      currency: "VND",
      unit: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });
  });

  it("validates calendar dates strictly", () => {
    assert.equal(isValidCalendarDate("2026-10-07"), true);
    assert.equal(isValidCalendarDate("2024-02-29"), true);
    assert.equal(isValidCalendarDate("2026-02-29"), false);
    assert.equal(isValidCalendarDate("0000-01-01"), false);
    assert.equal(isValidCalendarDate("2026-10-07\n"), false);
    assert.equal(isValidCalendarDate("2026-13-01"), false);
  });

  it("validates and compares positive canonical decimals", () => {
    assert.equal(isPositiveCanonicalDecimal("134250.875"), true);
    assert.equal(isPositiveCanonicalDecimal("0.5"), true);
    assert.equal(isPositiveCanonicalDecimal("0"), false);
    assert.equal(isPositiveCanonicalDecimal("01.5"), false);
    assert.equal(isPositiveCanonicalDecimal("1.50"), false);
    assert.equal(isPositiveCanonicalDecimal("1e5"), false);
    assert.equal(compareCanonicalDecimal("100.25", "99.9"), 1);
    assert.equal(compareCanonicalDecimal("100.25", "100.25"), 0);
    assert.equal(compareCanonicalDecimal("100.2", "100.25"), -1);
  });

  it("validates provider clocks and collectedAt timestamps", () => {
    assert.equal(isValidProviderClock("2026-10-07 15:00:00"), true);
    assert.equal(isValidProviderClock("2026-10-07T15:00:00.123456"), true);
    assert.equal(isValidProviderClock("2026-10-07 24:00:00"), false);
    assert.equal(isValidCollectedTimestamp("2026-10-07T15:00:00.123456Z"), true);
    assert.equal(isValidCollectedTimestamp("2026-10-07T15:00:00+07:00"), true);
    assert.equal(isValidCollectedTimestamp("2026-10-07T15:00:00-00:00"), false);
    assert.equal(isValidCollectedTimestamp("2026-10-07 15:00:00Z"), false);
  });

  it("validates semver and observed source provenance", () => {
    assert.equal(isSemver("4.0.8"), true);
    assert.equal(isSemver("4.0.9"), true);
    assert.equal(isSemver("2.6.2"), true);
    assert.equal(isSemver("2.6.3"), true);
    assert.equal(isSemver("future"), false);
    assert.equal(isSemver("5"), false);
    assert.equal(isSemver("3"), false);
    assert.equal(isSemver("v4.0.8"), false);
    assert.equal(isSemver("4.0.8-beta"), false);

    assert.equal(
      isValidObservedSource({
        provider: "KBS",
        connector: "vnstock",
        connectorVersion: "4.0.9",
        dependencyVersion: "2.6.3",
        mode: "observed",
      }),
      true,
    );
    assert.equal(
      isValidObservedSource({
        provider: "KBS",
        connector: "vnstock",
        connectorVersion: "future",
        dependencyVersion: "2.6.2",
        mode: "observed",
      }),
      false,
    );
  });

  it("computes exact BigInt close-to-close change and half-up 2-decimal percentage", () => {
    assert.deepEqual(observedCloseChange("100000.00000000000000001", "100000"), {
      direction: "up",
      change: "+0.00000000000000001",
      changePercent: "+0.00".replace("+", ""),
    });
    assert.deepEqual(observedCloseChange("134250.875", "132450.125"), {
      direction: "up",
      change: "+1800.75",
      changePercent: "+1.36",
    });
    assert.deepEqual(observedCloseChange("135999.95", "134250.875"), {
      direction: "up",
      change: "+1749.075",
      changePercent: "+1.30",
    });
    assert.deepEqual(observedCloseChange("995", "1000"), {
      direction: "down",
      change: "-5",
      changePercent: "-0.50",
    });
    assert.deepEqual(observedCloseChange("1005", "1000"), {
      direction: "up",
      change: "+5",
      changePercent: "+0.50",
    });
    assert.deepEqual(observedCloseChange("1000", "1000"), {
      direction: "flat",
      change: "0",
      changePercent: "0.00",
    });
    // Half-up tie: 1 / 2000 = 0.05% -> 0.05; 1 / 20000 = 0.005% -> 0.01%
    assert.equal(observedCloseChange("20001", "20000")?.changePercent, "+0.01");
    assert.equal(observedCloseChange("0", "100"), null);
    assert.equal(observedCloseChange("100", "0"), null);
    assert.equal(observedCloseChange("100.0", "100"), null);
    assert.equal(observedCloseChange("bad", "100"), null);
  });

  it("validates observed date ranges", () => {
    assert.equal(validObservedRange({ from: "2026-09-01", to: "2026-10-02" }), true);
    assert.equal(validObservedRange({ from: "2026-09-01", to: "2026-10-03" }), false);
    assert.equal(validObservedRange({ from: "2026-10-02", to: "2026-09-01" }), false);
  });
});
