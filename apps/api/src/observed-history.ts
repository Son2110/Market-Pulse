import type { ObservedLatestBatch } from "@marketpulse/contracts/observed";
import { Router, type ErrorRequestHandler } from "express";
import type { Db, Document } from "mongodb";
import { latestObservedRange, observedHistoryResponse, observedLatestBatchResponse, parseObservedHistoryQuery, parseObservedLatestQuery, validatedObservedAsset, type ObservedHistoryRange, type ObservedHistoryResponse, type ObservedLatestWindowResponse } from "./observed-history-contract.js";
import { observedCollectionStatusResponse, selectedDeliveryId, type ObservedCollectionStatusResponse } from "./observed-collection-status-contract.js";
import { isObservedMarketRepository, MongoObservedMarketRepository, type ObservedMarketRepository } from "./modules/market/observed-repository.js";
import { handleReadyRead, setNoStore } from "./platform/http/no-store-handler.js";
import { DependencyTimeoutError, withinTimeout } from "./platform/health/dependency-probes.js";
import { DEFAULT_SYMBOL_REGISTRY, type SymbolRegistry } from "./symbol-registry.js";

export interface ObservedHistoryReader {
  read(symbol: string, range: ObservedHistoryRange): Promise<ObservedHistoryResponse | null>;
  collectionStatus?(symbol: string, range: ObservedHistoryRange): Promise<ObservedCollectionStatusResponse | null>;
  latestWindow?(symbol?: string): Promise<ObservedLatestWindowResponse | null>;
  latestBatch?(symbols: string[]): Promise<ObservedLatestBatch>;
}

export class ObservedHistoryService implements ObservedHistoryReader {
  private readonly repository: ObservedMarketRepository;
  constructor(
    source: Db | ObservedMarketRepository,
    private readonly timeoutMs = 1000,
    private readonly registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
  ) {
    this.repository = isObservedMarketRepository(source) ? source : new MongoObservedMarketRepository(source);
  }
  /** Discovers the latest 30-calendar-day stored trading window for a registered observed symbol. */
  async latestWindow(symbol = "FPT"): Promise<ObservedLatestWindowResponse | null> {
    const normalized = symbol.toUpperCase();
    const profile = this.registry.profile(normalized);
    if (!profile) return null;
    const { assetId, adjustmentBasis } = profile;
    const deadline = performance.now() + Math.max(1, Math.trunc(this.timeoutMs));
    const remainingMs = () => {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) throw new DependencyTimeoutError();
      return remaining;
    };
    return withinTimeout(async () => {
      // CSOT also bounds selection and pool checkout; both reads share one deadline.
      const asset = await this.repository.findAssetById(assetId, { timeoutMs: remainingMs(), deadlineMs: deadline });
      remainingMs();
      if (!asset) return null;
      const data = validatedObservedAsset(normalized, asset, this.registry);
      const latestCandle = await this.repository.findLatestCandle(
        { assetId, adjustmentBasis },
        { timeoutMs: remainingMs(), deadlineMs: deadline, useCursorLifetime: true },
      );
      remainingMs();
      const rows = latestCandle ? [latestCandle] : [];
      const date: unknown = latestCandle?.record?.tradingDate;
      const range = rows.length ? latestObservedRange(typeof date === "string" ? date : "") : null;
      if (range) observedHistoryResponse(normalized, range, asset, rows, this.registry);
      return { data, meta: { status: range ? "available" : "no_data", provider: "KBS", interval: "1d", latestTradingDate: range?.to ?? null,
        range, calendarDays: 30, sourceAsOf: null, freshness: "unknown", completeness: "unknown", selectionSemantics: "max_stored_trading_date" } };
    }, this.timeoutMs);
  }
  /** Reads the latest stored daily candle per symbol in a single bounded batch query. */
  async latestBatch(symbols: string[]): Promise<ObservedLatestBatch> {
    const assetIds = symbols.map(symbol => {
      const profile = this.registry.profile(symbol);
      if (!profile || profile.assetType !== "equity") throw new Error("observed_history_invalid_symbol");
      return profile.assetId;
    });
    const deadline = performance.now() + Math.max(1, Math.trunc(this.timeoutMs));
    const remainingMs = () => {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) throw new DependencyTimeoutError();
      return remaining;
    };
    return withinTimeout(async () => {
      const assetDocs = await this.repository.findAssetsByIds(assetIds, {
        timeoutMs: remainingMs(),
        deadlineMs: deadline,
        useCursorLifetime: true,
      });
      remainingMs();
      const assetsById = new Map<string, Document>(assetDocs.map(doc => [doc._id, doc]));
      const candlesByAssetId = new Map<string, Document[]>();
      if (assetIds.length > 0) {
        const rows = await this.repository.findLatestBatchCandles(assetIds, {
          timeoutMs: remainingMs(),
          deadlineMs: deadline,
          useCursorLifetime: true,
        });
        remainingMs();
        for (const row of rows) {
          const assetId = typeof row.record === "object" && row.record !== null ? (row.record as Record<string, unknown>).assetId : undefined;
          if (typeof assetId !== "string") throw new Error("observed_history_invalid_storage");
          const bucket = candlesByAssetId.get(assetId) ?? [];
          if (bucket.length >= 2) throw new Error("observed_history_invalid_storage");
          bucket.push(row);
          candlesByAssetId.set(assetId, bucket);
        }
      }
      return observedLatestBatchResponse(symbols, assetsById, candlesByAssetId, this.registry);
    }, this.timeoutMs);
  }
  async read(symbol: string, range: ObservedHistoryRange): Promise<ObservedHistoryResponse | null> {
    const selected = await this.select(symbol, range, false);
    return selected?.history ?? null;
  }
  async collectionStatus(symbol: string, range: ObservedHistoryRange): Promise<ObservedCollectionStatusResponse | null> {
    const selected = await this.select(symbol, range, true);
    if (!selected) return null;
    const ids = [...new Set(selected.candles.map(selectedDeliveryId).filter((id): id is string => id !== null))];
    const deliveries = ids.length ? await this.repository.findDeliveriesByIds(ids, { timeoutMs: this.timeoutMs }) : [];
    return observedCollectionStatusResponse(selected.history, selected.candles, deliveries);
  }
  /** Selects and validates stored observed asset and latest candle projections for a registered symbol and date range. */
  private async select(symbol: string, range: ObservedHistoryRange, withDelivery: boolean) {
    const profile = this.registry.profile(symbol);
    if (!profile) return null;
    const assetId = profile.assetId;
    const deadline = performance.now() + Math.max(1, Math.trunc(this.timeoutMs));
    const remainingMs = () => {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) throw new DependencyTimeoutError();
      return remaining;
    };
    return withinTimeout(async () => {
      const asset = await this.repository.findAssetById(assetId, { timeoutMs: remainingMs(), deadlineMs: deadline });
      remainingMs();
      if (!asset) return null;
      const candles = await this.repository.findCandlesInRange(
        { assetId, adjustmentBasis: profile.adjustmentBasis, from: range.from, to: range.to },
        { timeoutMs: remainingMs(), deadlineMs: deadline, includeDeliveryId: withDelivery, useCursorLifetime: true },
      );
      remainingMs();
      return { history: observedHistoryResponse(symbol, range, asset, candles, this.registry), candles };
    }, this.timeoutMs);
  }
}

/** Creates the Express router for observed latest-window, history, and collection-status read endpoints. */
export function createObservedHistoryRouter(
  reader: ObservedHistoryReader,
  isReady: () => boolean = () => true,
  registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
) {
  const router = Router();
  router.use(setNoStore);
  router.get("/latest", async (request, response) => {
    const symbols = parseObservedLatestQuery(request.originalUrl, registry);
    if (!symbols) { response.status(400).json({ error: "invalid_query" }); return; }
    await handleReadyRead(response, {
      isReady: () => isReady() && Boolean(reader.latestBatch),
      read: () => reader.latestBatch!(symbols),
      unavailableError: "observed_latest_unavailable",
    });
  });
  router.get("/:symbol/latest-window", async (request, response) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(request.params.symbol)) { response.status(400).json({ error: "invalid_symbol" }); return; }
    if (new URL(request.originalUrl, "http://localhost").searchParams.size) { response.status(400).json({ error: "invalid_query" }); return; }
    const normalized = request.params.symbol.toUpperCase();
    if (!registry.profile(normalized)) { response.status(404).json({ error: "asset_not_found" }); return; }
    await handleReadyRead(response, {
      isReady,
      read: async () => reader.latestWindow ? reader.latestWindow(normalized) : null,
      notFoundError: "asset_not_found",
      unavailableError: "observed_latest_window_unavailable",
    });
  });
  for (const endpoint of ["history", "collection-status"] as const) router.get(`/:symbol/${endpoint}`, async (request, response) => {
    const symbol = request.params.symbol;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(symbol)) { response.status(400).json({ error: "invalid_symbol" }); return; }
    const range = parseObservedHistoryQuery(request.originalUrl);
    if (!range) { response.status(400).json({ error: "invalid_query" }); return; }
    const normalized = symbol.toUpperCase();
    if (!registry.profile(normalized)) { response.status(404).json({ error: "asset_not_found" }); return; }
    await handleReadyRead(response, {
      isReady,
      read: async () => endpoint === "history"
        ? reader.read(normalized, range)
        : reader.collectionStatus ? reader.collectionStatus(normalized, range) : null,
      notFoundError: "asset_not_found",
      unavailableError: endpoint === "history" ? "observed_history_unavailable" : "observed_collection_status_unavailable",
    });
  });
  const malformedPath: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    if (!(error instanceof URIError)) { next(error); return; }
    response.set("Cache-Control", "no-store").status(400).json({ error: "invalid_symbol" });
  };
  router.use(malformedPath);
  return router;
}
