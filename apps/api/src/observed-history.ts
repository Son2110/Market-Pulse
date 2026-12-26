import type { ObservedLatestBatch } from "@marketpulse/contracts/observed";
import { Router, type ErrorRequestHandler } from "express";
import type { Db, Document } from "mongodb";
import { latestObservedRange, observedAssetProjection, observedCandleProjection, observedHistoryResponse, observedLatestBatchResponse, parseObservedHistoryQuery, parseObservedLatestQuery, validatedObservedAsset, type ObservedHistoryRange, type ObservedHistoryResponse, type ObservedLatestWindowResponse } from "./observed-history-contract.js";
import { observedCollectionStatusResponse, observedDeliveryStatusProjection, selectedDeliveryId, type ObservedCollectionStatusResponse } from "./observed-collection-status-contract.js";
import { DependencyTimeoutError, withinTimeout } from "./platform/health/dependency-probes.js";
import { DEFAULT_SYMBOL_REGISTRY, type SymbolRegistry } from "./symbol-registry.js";

export interface ObservedHistoryReader {
  read(symbol: string, range: ObservedHistoryRange): Promise<ObservedHistoryResponse | null>;
  collectionStatus?(symbol: string, range: ObservedHistoryRange): Promise<ObservedCollectionStatusResponse | null>;
  latestWindow?(symbol?: string): Promise<ObservedLatestWindowResponse | null>;
  latestBatch?(symbols: string[]): Promise<ObservedLatestBatch>;
}

export class ObservedHistoryService implements ObservedHistoryReader {
  constructor(
    private readonly db: Db,
    private readonly timeoutMs = 1000,
    private readonly registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
  ) {}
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
      const assetTimeout = remainingMs();
      const asset = await this.db.collection<Document & { _id: string }>("observed_assets")
        .findOne({ _id: assetId }, { projection: observedAssetProjection, maxTimeMS: assetTimeout, timeoutMS: assetTimeout });
      remainingMs();
      if (!asset) return null;
      const data = validatedObservedAsset(normalized, asset, this.registry);
      const candleTimeout = remainingMs();
      const cursor = this.db.collection("observed_candles_latest").find({
        "record.assetId": assetId, "record.source.provider": "KBS", "record.interval": "1d", "record.adjustmentBasis": adjustmentBasis,
      }, { projection: observedCandleProjection, maxTimeMS: candleTimeout, timeoutMS: candleTimeout, timeoutMode: "cursorLifetime", hint: "asset_daily_history" })
        .sort({ "record.tradingDate": -1 }).limit(1);
      let rows: Document[];
      try { rows = await cursor.toArray(); }
      finally { await cursor.close({ timeoutMS: Math.max(1, Math.floor(deadline - performance.now())) }); }
      remainingMs();
      const date: unknown = rows[0]?.record?.tradingDate;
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
      const assetTimeout = remainingMs();
      const assetCursor = this.db.collection<Document & { _id: string }>("observed_assets")
        .find({ _id: { $in: assetIds } }, { projection: { ...observedAssetProjection, _id: 1 }, maxTimeMS: assetTimeout, timeoutMS: assetTimeout, timeoutMode: "cursorLifetime", singleBatch: true })
        .limit(assetIds.length);
      let assetDocs: (Document & { _id: string })[];
      try { assetDocs = await assetCursor.toArray(); }
      finally { await assetCursor.close({ timeoutMS: Math.max(1, Math.floor(deadline - performance.now())) }); }
      remainingMs();
      const assetsById = new Map<string, Document>(assetDocs.map(doc => [doc._id, doc]));
      const candlesByAssetId = new Map<string, Document[]>();
      if (assetIds.length > 0) {
        const candleTimeout = remainingMs();
        const cursor = this.db.collection("observed_candles_latest").aggregate([
          { $match: { "record.assetId": { $in: assetIds }, "record.source.provider": "KBS", "record.interval": "1d", "record.adjustmentBasis": "total_return_adjusted" } },
          { $sort: { "record.assetId": -1, "record.tradingDate": -1 } },
          { $group: { _id: "$record.assetId", docs: { $topN: { n: 2, sortBy: { "record.tradingDate": -1 }, output: "$$ROOT" } } } },
          { $unwind: "$docs" },
          { $replaceRoot: { newRoot: "$docs" } },
          { $project: observedCandleProjection },
        ], { maxTimeMS: candleTimeout, timeoutMS: candleTimeout, hint: "asset_daily_history", allowDiskUse: false });
        let rows: Document[];
        try { rows = await cursor.toArray(); }
        finally { await cursor.close({ timeoutMS: Math.max(1, Math.floor(deadline - performance.now())) }); }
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
    const deliveries = ids.length ? await this.db.collection<Document & { _id: string }>("ingestion_deliveries")
      .find({ _id: { $in: ids } }, { projection: observedDeliveryStatusProjection, maxTimeMS: this.timeoutMs }).limit(32).toArray() : [];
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
      const assetTimeout = remainingMs();
      const asset = await this.db.collection<Document & { _id: string }>("observed_assets")
        .findOne({ _id: assetId }, { projection: observedAssetProjection, maxTimeMS: assetTimeout, timeoutMS: assetTimeout });
      remainingMs();
      if (!asset) return null;
      const candleTimeout = remainingMs();
      const cursor = this.db.collection("observed_candles_latest").find({
        "record.assetId": assetId, "record.tradingDate": { $gte: range.from, $lte: range.to },
        "record.source.provider": "KBS", "record.interval": "1d", "record.adjustmentBasis": profile.adjustmentBasis,
      }, { projection: withDelivery ? { ...observedCandleProjection, deliveryId: 1 } : observedCandleProjection, maxTimeMS: candleTimeout, timeoutMS: candleTimeout, timeoutMode: "cursorLifetime", hint: "asset_daily_history" })
        .sort({ "record.tradingDate": 1 }).limit(33);
      let candles: Document[];
      try { candles = await cursor.toArray(); }
      finally { await cursor.close({ timeoutMS: Math.max(1, Math.floor(deadline - performance.now())) }); }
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
  router.get("/latest", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const symbols = parseObservedLatestQuery(request.originalUrl, registry);
    if (!symbols) { response.status(400).json({ error: "invalid_query" }); return; }
    try {
      if (!isReady() || !reader.latestBatch) throw new Error("not_ready");
      response.status(200).json(await reader.latestBatch(symbols));
    } catch { response.status(503).json({ error: "observed_latest_unavailable" }); }
  });
  router.get("/:symbol/latest-window", async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(request.params.symbol)) { response.status(400).json({ error: "invalid_symbol" }); return; }
    if (new URL(request.originalUrl, "http://localhost").searchParams.size) { response.status(400).json({ error: "invalid_query" }); return; }
    const normalized = request.params.symbol.toUpperCase();
    if (!registry.profile(normalized)) { response.status(404).json({ error: "asset_not_found" }); return; }
    try {
      if (!isReady()) throw new Error("not_ready");
      const result = await reader.latestWindow?.(normalized);
      if (!result) { response.status(404).json({ error: "asset_not_found" }); return; }
      response.status(200).json(result);
    } catch { response.status(503).json({ error: "observed_latest_window_unavailable" }); }
  });
  for (const endpoint of ["history", "collection-status"] as const) router.get(`/:symbol/${endpoint}`, async (request, response) => {
    response.set("Cache-Control", "no-store");
    const symbol = request.params.symbol;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(symbol)) { response.status(400).json({ error: "invalid_symbol" }); return; }
    const range = parseObservedHistoryQuery(request.originalUrl);
    if (!range) { response.status(400).json({ error: "invalid_query" }); return; }
    const normalized = symbol.toUpperCase();
    if (!registry.profile(normalized)) { response.status(404).json({ error: "asset_not_found" }); return; }
    try {
      if (!isReady()) throw new Error("not_ready");
      const history = endpoint === "history" ? await reader.read(normalized, range) : await reader.collectionStatus?.(normalized, range);
      if (!history) { response.status(404).json({ error: "asset_not_found" }); return; }
      response.status(200).json(history);
    } catch { response.status(503).json({ error: endpoint === "history" ? "observed_history_unavailable" : "observed_collection_status_unavailable" }); }
  });
  const malformedPath: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    if (!(error instanceof URIError)) { next(error); return; }
    response.set("Cache-Control", "no-store").status(400).json({ error: "invalid_symbol" });
  };
  router.use(malformedPath);
  return router;
}
