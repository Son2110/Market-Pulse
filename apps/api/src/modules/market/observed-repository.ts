import type { Db, Document } from "mongodb";
import { observedAssetProjection, observedCandleProjection } from "../../observed-history-contract.js";
import { observedDeliveryStatusProjection } from "../../observed-collection-status-contract.js";

export type IdentifiedDocument = Document & { _id: string };

export interface ObservedQueryOptions {
  timeoutMs: number;
  /** Optional monotonic deadline (performance.now() ms) used to bound cursor lifetime and close calls. */
  deadlineMs?: number;
  includeDeliveryId?: boolean;
  useCursorLifetime?: boolean;
}

export interface ObservedCandleFilter {
  assetId: string;
  adjustmentBasis: string;
}

export interface ObservedCandleRangeFilter extends ObservedCandleFilter {
  from: string;
  to: string;
}

/** Port abstracting read-only persistence queries for observed assets, daily candles, and delivery status. */
export interface ObservedMarketRepository {
  findAssetsByIds(assetIds: readonly string[], options: ObservedQueryOptions): Promise<IdentifiedDocument[]>;
  findAssetById(assetId: string, options: ObservedQueryOptions): Promise<Document | null>;
  findLatestCandle(filter: ObservedCandleFilter, options: ObservedQueryOptions): Promise<Document | null>;
  findCandlesInRange(filter: ObservedCandleRangeFilter, options: ObservedQueryOptions): Promise<Document[]>;
  findLatestBatchCandles(assetIds: readonly string[], options: ObservedQueryOptions): Promise<Document[]>;
  findDeliveriesByIds(deliveryIds: readonly string[], options: ObservedQueryOptions): Promise<IdentifiedDocument[]>;
}

export function isObservedMarketRepository(source: Db | ObservedMarketRepository): source is ObservedMarketRepository {
  return (
    typeof source === "object"
    && source !== null
    && "findAssetsByIds" in source
    && "findAssetById" in source
    && "findLatestCandle" in source
    && "findCandlesInRange" in source
    && "findLatestBatchCandles" in source
    && "findDeliveriesByIds" in source
  );
}

function closeTimeoutMs(deadlineMs: number | undefined, fallbackMs: number): number {
  if (deadlineMs === undefined) return Math.max(1, Math.trunc(fallbackMs));
  return Math.max(1, Math.floor(deadlineMs - performance.now()));
}

/** MongoDB adapter implementing ObservedMarketRepository with bounded timeouts, projections, and index hints. */
export class MongoObservedMarketRepository implements ObservedMarketRepository {
  constructor(private readonly db: Db) {}

  async findAssetsByIds(assetIds: readonly string[], options: ObservedQueryOptions): Promise<IdentifiedDocument[]> {
    if (assetIds.length === 0) return [];
    const findOptions = options.useCursorLifetime
      ? {
        projection: { ...observedAssetProjection, _id: 1 },
        maxTimeMS: options.timeoutMs,
        timeoutMS: options.timeoutMs,
        timeoutMode: "cursorLifetime" as const,
        singleBatch: true,
      }
      : {
        projection: { ...observedAssetProjection, _id: 1 },
        maxTimeMS: options.timeoutMs,
        singleBatch: true,
      };
    const cursor = this.db.collection<IdentifiedDocument>("observed_assets")
      .find({ _id: { $in: [...assetIds] } }, findOptions)
      .limit(assetIds.length);
    if (!options.useCursorLifetime) {
      return cursor.toArray();
    }
    try {
      return await cursor.toArray();
    } finally {
      await cursor.close({ timeoutMS: closeTimeoutMs(options.deadlineMs, options.timeoutMs) });
    }
  }

  async findAssetById(assetId: string, options: ObservedQueryOptions): Promise<Document | null> {
    return this.db.collection<IdentifiedDocument>("observed_assets")
      .findOne({ _id: assetId }, {
        projection: observedAssetProjection,
        maxTimeMS: options.timeoutMs,
        timeoutMS: options.timeoutMs,
      });
  }

  async findLatestCandle(filter: ObservedCandleFilter, options: ObservedQueryOptions): Promise<Document | null> {
    const cursor = this.db.collection("observed_candles_latest").find({
      "record.assetId": filter.assetId,
      "record.source.provider": "KBS",
      "record.interval": "1d",
      "record.adjustmentBasis": filter.adjustmentBasis,
    }, {
      projection: observedCandleProjection,
      maxTimeMS: options.timeoutMs,
      timeoutMS: options.timeoutMs,
      timeoutMode: "cursorLifetime",
      hint: "asset_daily_history",
    }).sort({ "record.tradingDate": -1 }).limit(1);
    try {
      const rows = await cursor.toArray();
      return rows[0] ?? null;
    } finally {
      await cursor.close({ timeoutMS: closeTimeoutMs(options.deadlineMs, options.timeoutMs) });
    }
  }

  async findCandlesInRange(filter: ObservedCandleRangeFilter, options: ObservedQueryOptions): Promise<Document[]> {
    const projection = options.includeDeliveryId
      ? { ...observedCandleProjection, deliveryId: 1 }
      : observedCandleProjection;
    const cursor = this.db.collection("observed_candles_latest").find({
      "record.assetId": filter.assetId,
      "record.tradingDate": { $gte: filter.from, $lte: filter.to },
      "record.source.provider": "KBS",
      "record.interval": "1d",
      "record.adjustmentBasis": filter.adjustmentBasis,
    }, {
      projection,
      maxTimeMS: options.timeoutMs,
      timeoutMS: options.timeoutMs,
      timeoutMode: "cursorLifetime",
      hint: "asset_daily_history",
    }).sort({ "record.tradingDate": 1 }).limit(33);
    try {
      return await cursor.toArray();
    } finally {
      await cursor.close({ timeoutMS: closeTimeoutMs(options.deadlineMs, options.timeoutMs) });
    }
  }

  async findLatestBatchCandles(assetIds: readonly string[], options: ObservedQueryOptions): Promise<Document[]> {
    if (assetIds.length === 0) return [];
    const cursor = this.db.collection("observed_candles_latest").aggregate([
      {
        $match: {
          "record.assetId": { $in: [...assetIds] },
          "record.source.provider": "KBS",
          "record.interval": "1d",
          "record.adjustmentBasis": "total_return_adjusted",
        },
      },
      { $sort: { "record.assetId": -1, "record.tradingDate": -1 } },
      { $group: { _id: "$record.assetId", docs: { $topN: { n: 2, sortBy: { "record.tradingDate": -1 }, output: "$$ROOT" } } } },
      { $unwind: "$docs" },
      { $replaceRoot: { newRoot: "$docs" } },
      { $project: observedCandleProjection },
    ], {
      maxTimeMS: options.timeoutMs,
      timeoutMS: options.timeoutMs,
      hint: "asset_daily_history",
      allowDiskUse: false,
    });
    try {
      return await cursor.toArray();
    } finally {
      await cursor.close({ timeoutMS: closeTimeoutMs(options.deadlineMs, options.timeoutMs) });
    }
  }

  async findDeliveriesByIds(deliveryIds: readonly string[], options: ObservedQueryOptions): Promise<IdentifiedDocument[]> {
    if (deliveryIds.length === 0) return [];
    return this.db.collection<IdentifiedDocument>("ingestion_deliveries")
      .find({ _id: { $in: [...deliveryIds] } }, {
        projection: observedDeliveryStatusProjection,
        maxTimeMS: options.timeoutMs,
      })
      .limit(32)
      .toArray();
  }
}
