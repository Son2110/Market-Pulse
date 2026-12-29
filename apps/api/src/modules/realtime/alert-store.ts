import { ObjectId, type Db } from "mongodb";
import {
  ALERT_EVENTS_COLLECTION,
  ALERT_EVENTS_TTL_SECONDS,
  ALERT_RULES_COLLECTION,
  type AlertCondition,
  type AlertEventRecord,
  type AlertRuleRecord,
} from "./types.js";

export interface CreateAlertRuleInput {
  userId: ObjectId;
  symbol: string;
  condition: AlertCondition;
  thresholdPrice: string;
  cooldownSeconds: number;
  now: Date;
}

export interface UpdateAlertRuleInput {
  condition?: AlertCondition;
  thresholdPrice?: string;
  cooldownSeconds?: number;
  enabled?: boolean;
  now: Date;
}

/** Port for alert rule CRUD and triggered alert event history persistence. */
export interface AlertRepository {
  initialize(): Promise<void>;
  countRulesByUser(userId: ObjectId): Promise<number>;
  listRulesByUser(userId: ObjectId): Promise<AlertRuleRecord[]>;
  listEnabledRulesBySymbol(symbol: string): Promise<AlertRuleRecord[]>;
  createRule(input: CreateAlertRuleInput): Promise<AlertRuleRecord>;
  updateRule(id: ObjectId, userId: ObjectId, input: UpdateAlertRuleInput): Promise<AlertRuleRecord | null>;
  deleteRule(id: ObjectId, userId: ObjectId): Promise<boolean>;
  updateRuleState(id: ObjectId, lastSide: "above" | "below", lastTriggeredAt?: Date): Promise<void>;
  recordEvent(event: Omit<AlertEventRecord, "_id">): Promise<AlertEventRecord>;
  listEventsByUser(userId: ObjectId, limit: number): Promise<AlertEventRecord[]>;
}

/** MongoDB adapter managing ordinary collections alert_rules and alert_events (30-day TTL). */
export class MongoAlertRepository implements AlertRepository {
  constructor(private readonly db: Db) {}

  private rules() {
    return this.db.collection<AlertRuleRecord>(ALERT_RULES_COLLECTION);
  }

  private events() {
    return this.db.collection<AlertEventRecord>(ALERT_EVENTS_COLLECTION);
  }

  async initialize(): Promise<void> {
    await Promise.all([
      this.rules().createIndex({ userId: 1, createdAt: -1 }, { name: "user_created_desc" }),
      this.rules().createIndex({ enabled: 1, symbol: 1 }, { name: "enabled_symbol" }),
      this.events().createIndex({ userId: 1, triggeredAt: -1 }, { name: "user_triggered_desc" }),
      this.events().createIndex(
        { triggeredAt: 1 },
        { name: "triggered_ttl", expireAfterSeconds: ALERT_EVENTS_TTL_SECONDS },
      ),
    ]);
  }

  async countRulesByUser(userId: ObjectId): Promise<number> {
    return this.rules().countDocuments({ userId }, { maxTimeMS: 1000 });
  }

  async listRulesByUser(userId: ObjectId): Promise<AlertRuleRecord[]> {
    return this.rules().find({ userId }, { maxTimeMS: 1000 }).sort({ createdAt: -1 }).limit(50).toArray();
  }

  async listEnabledRulesBySymbol(symbol: string): Promise<AlertRuleRecord[]> {
    return this.rules().find({ enabled: true, symbol: symbol.toUpperCase() }, { maxTimeMS: 1000 }).limit(500).toArray();
  }

  async createRule(input: CreateAlertRuleInput): Promise<AlertRuleRecord> {
    const record: AlertRuleRecord = {
      _id: new ObjectId(),
      userId: input.userId,
      symbol: input.symbol.toUpperCase(),
      condition: input.condition,
      thresholdPrice: input.thresholdPrice,
      cooldownSeconds: input.cooldownSeconds,
      enabled: true,
      lastSide: "unknown",
      lastTriggeredAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    };
    await this.rules().insertOne(record);
    return record;
  }

  async updateRule(id: ObjectId, userId: ObjectId, input: UpdateAlertRuleInput): Promise<AlertRuleRecord | null> {
    const $set: Partial<AlertRuleRecord> = { updatedAt: input.now };
    if (input.condition !== undefined) {
      $set.condition = input.condition;
      $set.lastSide = "unknown";
    }
    if (input.thresholdPrice !== undefined) {
      $set.thresholdPrice = input.thresholdPrice;
      $set.lastSide = "unknown";
    }
    if (input.cooldownSeconds !== undefined) $set.cooldownSeconds = input.cooldownSeconds;
    if (input.enabled !== undefined) {
      $set.enabled = input.enabled;
      if (input.enabled) $set.lastSide = "unknown";
    }
    return this.rules().findOneAndUpdate(
      { _id: id, userId },
      { $set },
      { returnDocument: "after", includeResultMetadata: false, maxTimeMS: 1000 },
    );
  }

  async deleteRule(id: ObjectId, userId: ObjectId): Promise<boolean> {
    const result = await this.rules().deleteOne({ _id: id, userId });
    return result.deletedCount > 0;
  }

  async updateRuleState(id: ObjectId, lastSide: "above" | "below", lastTriggeredAt?: Date): Promise<void> {
    const $set: Partial<AlertRuleRecord> = { lastSide };
    if (lastTriggeredAt) $set.lastTriggeredAt = lastTriggeredAt;
    await this.rules().updateOne({ _id: id }, { $set });
  }

  async recordEvent(event: Omit<AlertEventRecord, "_id">): Promise<AlertEventRecord> {
    const record: AlertEventRecord = { _id: new ObjectId(), ...event };
    await this.events().insertOne(record);
    return record;
  }

  async listEventsByUser(userId: ObjectId, limit: number): Promise<AlertEventRecord[]> {
    const bounded = Math.min(100, Math.max(1, Math.trunc(limit)));
    return this.events().find({ userId }, { maxTimeMS: 1000 }).sort({ triggeredAt: -1 }).limit(bounded).toArray();
  }
}
