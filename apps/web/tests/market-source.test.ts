import assert from "node:assert/strict";
import test from "node:test";
import { resolveDefaultMarketSource } from "../src/market-source.js";
import { detailHref, detailMode, searchReturnHref, validatedSearchSource } from "../src/observed-detail.js";
import { overviewHref, overviewMode } from "../src/observed-market-overview.js";
import { searchHref, searchRootHref, searchSource } from "../src/stock-search.js";
import { DEFAULT_SYMBOL_REGISTRY } from "../src/symbol-registry.js";
import { watchlistHref, watchlistMode } from "../src/watchlist-session.js";

test("resolveDefaultMarketSource defaults to fixture and rejects invalid values", () => {
  assert.equal(resolveDefaultMarketSource(undefined), "fixture");
  assert.equal(resolveDefaultMarketSource("fixture"), "fixture");
  assert.equal(resolveDefaultMarketSource("observed"), "observed");
  for (const bad of ["", "FIXTURE", "observed ", "live", null, 1]) {
    assert.throws(() => resolveDefaultMarketSource(bad), /Invalid DEFAULT_MARKET_SOURCE configuration/);
  }
});

test("mode and href helpers preserve fixture defaults and support observed default with explicit fixture override", () => {
  // Default = fixture (preserves clean legacy URLs)
  assert.equal(searchSource("", "fixture"), "fixture");
  assert.equal(searchRootHref("fixture", "fixture"), "/");
  assert.equal(searchRootHref("observed", "fixture"), "/?source=observed");
  assert.equal(searchHref("FPT", "fixture", "fixture"), "/?q=FPT");
  assert.equal(searchHref("FPT", "observed", "fixture"), "/?source=observed&q=FPT");
  assert.deepEqual(overviewMode("", "fixture"), { kind: "fixture" });
  assert.equal(overviewHref("fixture", undefined, "fixture"), "/market");
  assert.equal(overviewHref("observed", undefined, "fixture"), "/market?source=observed&window=latest");
  assert.deepEqual(detailMode("", "FPT", DEFAULT_SYMBOL_REGISTRY, "fixture"), { kind: "fixture" });
  assert.equal(detailHref("FPT", "fixture", null, undefined, "fixture", "fixture"), "/stocks/FPT");
  assert.deepEqual(watchlistMode("", "fixture"), { kind: "fixture" });
  assert.equal(watchlistHref("fixture", "fixture"), "/watchlists");

  // Default = observed (missing ?source defaults to observed/latest; fixture links carry ?source=fixture)
  assert.equal(searchSource("", "observed"), "observed");
  assert.equal(searchSource("?source=fixture", "observed"), "fixture");
  assert.equal(searchRootHref("observed", "observed"), "/?source=observed");
  assert.equal(searchRootHref("fixture", "observed"), "/?source=fixture");
  assert.equal(searchHref("FPT", "fixture", "observed"), "/?source=fixture&q=FPT");
  assert.equal(validatedSearchSource("", "observed"), "observed");
  assert.equal(validatedSearchSource("?searchSource=fixture", "observed"), "fixture");
  assert.equal(searchReturnHref("?search=FPT", "observed"), "/?source=observed&q=FPT");
  assert.equal(searchReturnHref("?search=FPT&searchSource=fixture", "observed"), "/?source=fixture&q=FPT");

  assert.deepEqual(overviewMode("", "observed"), { kind: "latest" });
  assert.deepEqual(overviewMode("?source=fixture", "observed"), { kind: "fixture" });
  assert.deepEqual(overviewMode("?from=2026-09-28&to=2026-10-07", "observed"), { kind: "observed", range: { from: "2026-09-28", to: "2026-10-07" } });
  assert.equal(overviewHref("fixture", undefined, "observed"), "/market?source=fixture");

  assert.deepEqual(detailMode("", "FPT", DEFAULT_SYMBOL_REGISTRY, "observed"), { kind: "latest" });
  assert.deepEqual(detailMode("?source=fixture", "FPT", DEFAULT_SYMBOL_REGISTRY, "observed"), { kind: "fixture" });
  assert.equal(detailMode("", "AAA", DEFAULT_SYMBOL_REGISTRY, "observed").kind, "invalid");
  assert.equal(detailHref("FPT", "fixture", "FPT", undefined, "fixture", "observed"), "/stocks/FPT?source=fixture&search=FPT&searchSource=fixture");
  assert.equal(detailHref("FPT", "observed", "FPT", undefined, "fixture", "observed"), "/stocks/FPT?source=observed&window=latest&search=FPT&searchSource=fixture");
  assert.equal(detailHref("FPT", "observed", "FPT", undefined, "observed", "fixture"), "/stocks/FPT?source=observed&window=latest&search=FPT&searchSource=observed");

  assert.deepEqual(watchlistMode("", "observed"), { kind: "observed" });
  assert.deepEqual(watchlistMode("?source=fixture", "observed"), { kind: "fixture" });
  assert.equal(watchlistHref("fixture", "observed"), "/watchlists?source=fixture");
  assert.equal(watchlistHref("observed", "observed"), "/watchlists?source=observed");
});
