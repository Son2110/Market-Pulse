import { Router } from "express";
import type { Db } from "mongodb";
import { validatedObservedAsset } from "./observed-history-contract.js";
import type { Dataset, ObservedAsset } from "./ingestion-contract.js";
import { isObservedMarketRepository, MongoObservedMarketRepository, type ObservedMarketRepository } from "./modules/market/observed-repository.js";
import { handleReadyRead, setNoStore } from "./platform/http/no-store-handler.js";
import { OBSERVED_STOCK_REFERENCE_CATALOG, type StockReferenceEntry } from "./stock-reference-catalog.js";
import { normalizeSearchText, parseSearchQuery } from "./stock-search.js";
import { withinTimeout } from "./platform/health/dependency-probes.js";
import { DEFAULT_SYMBOL_REGISTRY, type SymbolProfile, type SymbolRegistry } from "./symbol-registry.js";

export interface ObservedSearchResponse {
  data: Array<{
    asset: ObservedAsset;
    companyName: string;
    aliases: string[];
    hasData: boolean;
    reference: { origin: "curated_reference"; officialSources: string[]; reviewedOn: string };
  }>;
  meta: { scope: "stored observed equities"; label: string; provider: "KBS";
    dataset: Dataset | null; sourceAsOf: null; collectedAt: null; freshness: "unknown"; coverage: string[]; availability: "catalog_only"; assetOrigin: "stored_observed_asset" };
}
export interface ObservedSearchReader { search(query: string): Promise<ObservedSearchResponse> }

/** Builds the canonical observed equity asset object for a registered equity symbol profile. */
function canonicalObservedEquityAsset(profile: SymbolProfile): ObservedAsset {
  return {
    assetId: profile.assetId,
    symbol: profile.symbol,
    assetType: "equity",
    currency: "VND",
    unit: "VND",
    timezone: "Asia/Ho_Chi_Minh",
  };
}

/** Builds the ordered list of registered equity catalog entries paired with their curated company references. */
function buildCatalogEntries(registry: SymbolRegistry, catalog: readonly StockReferenceEntry[]) {
  return registry.symbols
    .filter(profile => profile.assetType === "equity")
    .flatMap(profile => {
      const entry = catalog.find(item => item.symbol === profile.symbol);
      return entry ? [{ profile, entry }] : [];
    });
}

export class ObservedSearchService implements ObservedSearchReader {
  private readonly repository: ObservedMarketRepository;
  private readonly entries: ReturnType<typeof buildCatalogEntries>;
  private readonly coverage: string[];
  constructor(
    source: Db | ObservedMarketRepository,
    private readonly timeoutMs = 1000,
    private readonly registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
    private readonly catalog: readonly StockReferenceEntry[] = OBSERVED_STOCK_REFERENCE_CATALOG,
  ) {
    this.repository = isObservedMarketRepository(source) ? source : new MongoObservedMarketRepository(source);
    this.entries = buildCatalogEntries(this.registry, this.catalog);
    this.coverage = this.entries.map(item => item.profile.symbol);
  }
  /** Searches registered observed equities against curated company names and aliases, annotating each hit with stored data availability. */
  async search(query: string): Promise<ObservedSearchResponse> {
    const ids = this.entries.map(item => item.profile.assetId);
    const byAssetId = new Map(this.entries.map(item => [item.profile.assetId, item.profile]));
    const documents = await withinTimeout(() => this.repository.findAssetsByIds(ids, { timeoutMs: this.timeoutMs }), this.timeoutMs);
    const byId = new Map<string, NonNullable<ReturnType<typeof validatedObservedAsset>>>();
    for (const document of documents) {
      const profile = typeof document._id === "string" ? byAssetId.get(document._id) : undefined;
      if (!profile) throw new Error("Invalid observed asset");
      byId.set(document._id, validatedObservedAsset(profile.symbol, document, this.registry));
    }
    const normalized = normalizeSearchText(query);
    const ranked: { tier: number; hasData: boolean; item: ObservedSearchResponse["data"][number] }[] = [];
    let dataset: Dataset | null = null;
    for (const { profile, entry } of this.entries) {
      const stored = byId.get(profile.assetId) ?? null;
      if (stored) dataset ??= stored.dataset;
      const normalizedSymbol = normalizeSearchText(entry.symbol);
      const isMatch = normalizedSymbol.includes(normalized)
        || [entry.companyName, ...entry.aliases].some(term => normalizeSearchText(term).includes(normalized));
      if (isMatch) {
        const tier = normalizedSymbol === normalized ? 0 : normalizedSymbol.startsWith(normalized) ? 1 : 2;
        ranked.push({
          tier,
          hasData: Boolean(stored),
          item: {
            asset: stored ? stored.asset : canonicalObservedEquityAsset(profile),
            companyName: entry.companyName,
            aliases: [...entry.aliases],
            hasData: Boolean(stored),
            reference: { origin: "curated_reference", officialSources: [...entry.officialSources], reviewedOn: entry.reviewedOn },
          },
        });
      }
    }
    ranked.sort((a, b) => (a.tier - b.tier) || (Number(b.hasData) - Number(a.hasData)) || a.item.asset.symbol.localeCompare(b.item.asset.symbol));
    const data = ranked.map(entry => entry.item);
    return {
      data,
      meta: { scope: "stored observed equities", label: `STORED OBSERVED ASSET CATALOG — COVERAGE LIMITED TO ${this.coverage.join(", ")}`, provider: "KBS",
        dataset, sourceAsOf: null, collectedAt: null, freshness: "unknown", coverage: [...this.coverage], availability: "catalog_only", assetOrigin: "stored_observed_asset" },
    };
  }
}

/** Creates the Express router for the stored observed asset catalog search endpoint. */
export function createObservedSearchRouter(reader: ObservedSearchReader, isReady: () => boolean = () => true) {
  const router = Router();
  router.use(setNoStore);
  router.get("/search", async (request, response) => {
    const parsed = parseSearchQuery(request.originalUrl);
    if (!parsed) { response.status(400).json({ error: "invalid_query" }); return; }
    await handleReadyRead(response, {
      isReady,
      read: () => reader.search(parsed.query),
      unavailableError: "observed_asset_search_unavailable",
    });
  });
  return router;
}
