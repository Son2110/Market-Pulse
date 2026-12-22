import { MongoServerError, type Collection, type Db, type Document } from "mongodb";
import { classifyPayload, type ClassifiedPayload, type FixturePayload, type Payload, type PayloadFamily } from "./ingestion-contract.js";
import { ContractError, canonicalJson, digest, type Json } from "./platform/contracts/json.js";
import { ObservedStore, observedCollectionSchemas } from "./observed-store.js";
import { GoldStore, goldCollectionSchemas } from "./gold-store.js";
import { DEFAULT_SYMBOL_REGISTRY, type SymbolRegistry } from "./symbol-registry.js";

export const ACTIVE_STATUSES: DeliveryStatus[] = ["accepted", "queued", "running"];
export const MAX_ATTEMPTS = 3;
export const PROGRESS_BATCH_SIZE = 25;
export const TERMINAL_DELIVERY_TTL_SECONDS = 90 * 86400;
export type DeliveryStatus = "accepted" | "queued" | "running" | "success" | "failure";
export interface Counts { assets: number; observations: number }
export interface Delivery {
  _id: string; payloadDigest: string; payload: Payload; provider: string; schemaVersion: string;
  dataset: Payload["dataset"]; serverReceivedAt: Date; updatedAt: Date; status: DeliveryStatus;
  attempts: number; counts: Counts; family?: PayloadFamily; startedAt?: Date; finishedAt?: Date; errorCode?: string;
}
interface Canonical extends Document { _id: string; rowDigest: string; record: Json; dataset: Payload["dataset"]; firstDeliveryId: string }
export class IdentityConflict extends Error { constructor() { super("canonical_identity_conflict"); } }
export class DeliveryConflict extends Error { constructor() { super("delivery_identity_conflict"); } }
function duplicate(error: unknown): boolean { return error instanceof MongoServerError && error.code === 11000; }

/** Validates a stored delivery record against its payload digest, provider, schema version, and dataset metadata. */
export function classifyDelivery(
  delivery: Pick<Delivery, "payload" | "payloadDigest" | "provider" | "schemaVersion" | "dataset" | "family">,
  registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
): ClassifiedPayload {
  const classified = classifyPayload(delivery.payload, registry);
  if (!delivery.dataset || typeof delivery.dataset !== "object" || Array.isArray(delivery.dataset)) throw new ContractError();
  if (
    digest(classified.payload as unknown as Json) !== delivery.payloadDigest ||
    classified.provider !== delivery.provider ||
    classified.schemaVersion !== delivery.schemaVersion ||
    canonicalJson(classified.dataset) !== canonicalJson(delivery.dataset) ||
    (delivery.family !== undefined && delivery.family !== classified.family)
  ) throw new ContractError();
  return classified;
}

export class IngestionStore {
  readonly deliveries: Collection<Delivery>;
  readonly assets: Collection<Canonical>;
  readonly observations: Collection<Canonical>;
  readonly observed: ObservedStore;
  readonly gold: GoldStore;
  constructor(readonly db: Db, private readonly registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY) {
    this.deliveries = db.collection<Delivery>("ingestion_deliveries");
    this.assets = db.collection<Canonical>("canonical_assets");
    this.observations = db.collection<Canonical>("canonical_observations");
    this.observed = new ObservedStore(db);
    this.gold = new GoldStore(db);
  }
  async initialize(): Promise<void> {
    const definitions = [
      ["ingestion_deliveries", {
        bsonType: "object", required: ["_id", "payloadDigest", "payload", "provider", "schemaVersion", "dataset", "serverReceivedAt", "updatedAt", "status", "attempts", "counts"],
        properties: { _id: { bsonType: "string", maxLength: 100 }, payloadDigest: { bsonType: "string", pattern: "^[a-f0-9]{64}$" },
          payload: { bsonType: "object", properties: { assets: { bsonType: "array", maxItems: 32 }, candles: { bsonType: "array", maxItems: 1000 }, quotes: { bsonType: "array", maxItems: 1000 }, indexObservations: { bsonType: "array", maxItems: 1000 }, observations: { bsonType: "array", maxItems: 500 } } },
          status: { enum: [...ACTIVE_STATUSES, "success", "failure"] }, attempts: { bsonType: ["int", "double"], minimum: 0 },
          serverReceivedAt: { bsonType: "date" }, updatedAt: { bsonType: "date" }, counts: { bsonType: "object" }, errorCode: { bsonType: "string", maxLength: 64 } },
      }],
      ...["canonical_assets", "canonical_observations"].map(name => [name, { bsonType: "object", required: ["_id", "rowDigest", "record", "dataset", "firstDeliveryId"], properties: { _id: { bsonType: "string" }, rowDigest: { bsonType: "string", pattern: "^[a-f0-9]{64}$" }, record: { bsonType: "object" }, dataset: { bsonType: "object" }, firstDeliveryId: { bsonType: "string" } } }]),
      ...observedCollectionSchemas,
      ...goldCollectionSchemas,
    ] as const;
    for (const [name, schema] of definitions) {
      const validator = { $jsonSchema: schema };
      try { await this.db.createCollection(name as string, { validator, validationAction: "error", validationLevel: "strict" }); }
      catch (error) { if (!(error instanceof MongoServerError) || error.code !== 48) throw error; await this.db.command({ collMod: name, validator, validationAction: "error", validationLevel: "strict" }); }
    }
    await this.deliveries.createIndex({ status: 1, updatedAt: 1 }, { name: "outbox_nonterminal" });
    await this.deliveries.createIndex(
      { finishedAt: 1 },
      {
        name: "terminal_deliveries_ttl",
        expireAfterSeconds: TERMINAL_DELIVERY_TTL_SECONDS,
        partialFilterExpression: { status: { $in: ["success", "failure"] } },
      },
    );
    await this.observed.initialize();
    await this.gold.initialize();
  }
  /** Accepts and durably records an ingestion delivery or returns an existing idempotent delivery. */
  async accept(id: string, payloadDigest: string, payload: Payload): Promise<Delivery> {
    const classified = classifyPayload(payload, this.registry);
    if (digest(classified.payload as unknown as Json) !== payloadDigest) throw new ContractError();
    const now = new Date();
    const delivery: Delivery = { _id: id, payloadDigest, family: classified.family, payload: classified.payload, provider: classified.provider, schemaVersion: classified.schemaVersion,
      dataset: classified.dataset, serverReceivedAt: now, updatedAt: now, status: "accepted", attempts: 0, counts: { assets: 0, observations: 0 } };
    try { await this.deliveries.insertOne(delivery, { writeConcern: { w: 1, j: true } }); return delivery; }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await this.deliveries.findOne({ _id: id });
      if (!existing || existing.payloadDigest !== payloadDigest) throw new DeliveryConflict();
      // Preserve legacy unknown/null family failure receipts while validating their stored payload and identity.
      const family: unknown = existing.family;
      classifyDelivery(existing.status === "failure" && existing.errorCode === "invalid_contract" && (family === "unknown" || family === null) ? { ...existing, family: undefined } : existing, this.registry);
      return existing;
    }
  }
  async terminal(id: string, status: "success" | "failure", counts: Counts, errorCode?: string, attempt?: number): Promise<void> {
    await this.deliveries.updateOne({ _id: id, status: { $in: ACTIVE_STATUSES }, ...(attempt === undefined ? {} : { attempts: attempt }) }, { $set: { status, counts, finishedAt: new Date(), updatedAt: new Date(), ...(errorCode ? { errorCode } : {}) }, ...(errorCode ? {} : { $unset: { errorCode: "" } }) });
  }
  /** Persists canonical assets and observations for an accepted delivery across its storage family. */
  async persist(delivery: Delivery, afterWrite?: (count: number) => Promise<void>, afterRevision?: () => Promise<void>, afterSnapshot?: () => Promise<void>): Promise<Counts> {
    const classified = classifyDelivery(delivery, this.registry);
    const counts = { assets: 0, observations: 0 };
    let dirty = 0;
    const flushProgress = async () => {
      if (dirty === 0) return;
      await this.deliveries.updateOne({ _id: delivery._id, status: "running", attempts: delivery.attempts }, { $set: { counts, updatedAt: new Date() } });
      dirty = 0;
    };
    const progress = async (kind: "assets" | "observations") => {
      counts[kind]++;
      dirty++;
      if (afterWrite !== undefined || dirty >= PROGRESS_BATCH_SIZE) {
        await flushProgress();
      }
      await afterWrite?.(counts.assets + counts.observations);
    };
    try {
      switch (classified.family) {
        case "synthetic-gold":
          await this.gold.persist(delivery, classified.payload, progress, afterRevision, afterSnapshot);
          break;
        case "observed-candle":
          await this.observed.persist(delivery, classified.payload, progress, afterRevision);
          break;
        case "fixture-market":
          await this.persistFixture(delivery, classified.payload, progress);
          break;
      }
    } catch (error) {
      await flushProgress().catch(() => undefined);
      throw error;
    }
    await flushProgress();
    return counts;
  }
  private async persistFixture(delivery: Delivery, payload: FixturePayload, progress: (kind: "assets" | "observations") => Promise<void>): Promise<void> {
    const insert = async (collection: Collection<Canonical>, id: string, record: Json, natural: Document) => {
      const rowDigest = digest({ record, dataset: payload.dataset });
      try { await collection.insertOne({ _id: id, rowDigest, record, dataset: payload.dataset, firstDeliveryId: delivery._id, ...natural }); }
      catch (error) {
        if (!duplicate(error)) throw error;
        const existing = await collection.findOne({ _id: id }, { projection: { rowDigest: 1 } });
        if (!existing || existing.rowDigest !== rowDigest) throw new IdentityConflict();
      }
    };
    for (const asset of payload.assets) { await insert(this.assets, asset.assetId, asset, { assetId: asset.assetId }); await progress("assets"); }
    for (const [kind, rows] of [["candle", payload.candles], ["quote", payload.quotes], ["index", payload.indexObservations]] as const) for (const row of rows) {
      const identity: Json[] = kind === "candle" ? [kind, row.assetId, row.source.provider, "1d", row.tradingDate, row.adjustmentBasis] : [kind, row.assetId, row.source.provider, row.tradingDate];
      await insert(this.observations, digest(identity), row, { kind, assetId: row.assetId, provider: row.source.provider, tradingDate: row.tradingDate, ...(kind === "candle" ? { interval: "1d", adjustmentBasis: row.adjustmentBasis } : {}) });
      await progress("observations");
    }
  }
}
export function receipt(delivery: Delivery) {
  return { deliveryId: delivery._id, payloadDigest: delivery.payloadDigest, status: delivery.status, provider: delivery.provider,
    attempts: delivery.attempts, counts: delivery.counts, serverReceivedAt: delivery.serverReceivedAt, updatedAt: delivery.updatedAt,
    ...(delivery.finishedAt ? { finishedAt: delivery.finishedAt } : {}), ...(delivery.errorCode ? { errorCode: delivery.errorCode } : {}) };
}
