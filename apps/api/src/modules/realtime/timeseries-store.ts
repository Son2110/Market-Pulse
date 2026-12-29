import type { Db } from "mongodb";
import {
  REALTIME_FRESHNESS,
  REALTIME_MODE,
  REALTIME_PROVIDER,
  REALTIME_TICK_LABEL,
  REALTIME_TIMEZONE,
  TIME_SERIES_COLLECTION,
  TIME_SERIES_TTL_SECONDS,
  type RealtimeTick,
} from "./types.js";

export interface TimeSeriesTickDocument {
  ts: Date;
  meta: {
    symbol: string;
    mode: typeof REALTIME_MODE;
    provider: typeof REALTIME_PROVIDER;
  };
  price: string;
  volume: number;
  sequence: number;
}

/** Port for append-only high-throughput time-series tick persistence. */
export interface TimeSeriesTickRepository {
  initialize(): Promise<void>;
  insertBatch(ticks: readonly RealtimeTick[]): Promise<number>;
  readRecent(symbol: string, limit: number, windowMinutes: number, now?: Date): Promise<RealtimeTick[]>;
}

function toDocument(tick: RealtimeTick): TimeSeriesTickDocument {
  return {
    ts: new Date(tick.ts),
    meta: {
      symbol: tick.symbol,
      mode: tick.mode,
      provider: tick.provider,
    },
    price: tick.price,
    volume: tick.volume,
    sequence: tick.sequence,
  };
}

function toTick(doc: TimeSeriesTickDocument): RealtimeTick {
  return {
    symbol: doc.meta.symbol,
    price: doc.price,
    volume: doc.volume,
    ts: doc.ts.toISOString(),
    mode: REALTIME_MODE,
    label: REALTIME_TICK_LABEL,
    provider: REALTIME_PROVIDER,
    currency: "VND",
    unit: "VND",
    timezone: REALTIME_TIMEZONE,
    freshness: REALTIME_FRESHNESS,
    sequence: doc.sequence,
  };
}

/** MongoDB 8.0 Native Time Series collection adapter (columnar buckets + 7-day automatic expiration). */
export class MongoTimeSeriesTickRepository implements TimeSeriesTickRepository {
  constructor(private readonly db: Db, private readonly ttlSeconds = TIME_SERIES_TTL_SECONDS) {}

  async initialize(): Promise<void> {
    const existing = await this.db.listCollections({ name: TIME_SERIES_COLLECTION }, { nameOnly: true }).toArray();
    if (existing.length === 0) {
      try {
        await this.db.createCollection(TIME_SERIES_COLLECTION, {
          timeseries: {
            timeField: "ts",
            metaField: "meta",
            granularity: "seconds",
          },
          expireAfterSeconds: this.ttlSeconds,
        });
      } catch (error) {
        // Concurrent api/worker startup can race on collection creation.
        const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
        if (code !== 48) throw error;
      }
    }
    await this.db.collection<TimeSeriesTickDocument>(TIME_SERIES_COLLECTION).createIndex(
      { "meta.symbol": 1, ts: -1 },
      { name: "symbol_ts_desc" },
    );
  }

  async insertBatch(ticks: readonly RealtimeTick[]): Promise<number> {
    if (ticks.length === 0) return 0;
    const docs = ticks.map(toDocument);
    const result = await this.db.collection<TimeSeriesTickDocument>(TIME_SERIES_COLLECTION).insertMany(docs, { ordered: false });
    return result.insertedCount;
  }

  async readRecent(symbol: string, limit: number, windowMinutes: number, now = new Date()): Promise<RealtimeTick[]> {
    const boundedLimit = Math.min(200, Math.max(1, Math.trunc(limit)));
    const since = new Date(now.getTime() - Math.max(1, windowMinutes) * 60_000);
    const docs = await this.db.collection<TimeSeriesTickDocument>(TIME_SERIES_COLLECTION)
      .find(
        { "meta.symbol": symbol.toUpperCase(), ts: { $gte: since } },
        { maxTimeMS: 1000 },
      )
      .sort({ ts: -1 })
      .limit(boundedLimit)
      .toArray();
    return docs.reverse().map(toTick);
  }
}
