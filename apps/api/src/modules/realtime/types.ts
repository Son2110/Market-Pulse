import type { ObjectId } from "mongodb";

export const REALTIME_STREAM_KEY = "mp:ticks:stream";
export const REALTIME_STREAM_GROUP = "mp-alert-engine";
export const REALTIME_STREAM_MAXLEN = 10_000;
export const REALTIME_TICKS_CHANNEL = "mp:ticks:pub";
export const REALTIME_ALERTS_CHANNEL = "mp:alerts:pub";

export const REALTIME_TICK_LABEL = "SYNTHETIC REAL-TIME STREAM — NOT LIVE MARKET DATA";
export const REALTIME_MODE = "synthetic_stream" as const;
export const REALTIME_FRESHNESS = "simulated" as const;
export const REALTIME_PROVIDER = "marketpulse-synthetic-stream" as const;
export const REALTIME_TIMEZONE = "Asia/Ho_Chi_Minh" as const;

export const MAX_ALERT_RULES_PER_USER = 20;
export const MAX_ALERTS_PER_USER_PER_MINUTE = 30;
export const MIN_ALERT_COOLDOWN_SECONDS = 5;
export const MAX_ALERT_COOLDOWN_SECONDS = 86_400;
export const DEFAULT_ALERT_COOLDOWN_SECONDS = 60;

export const TIME_SERIES_COLLECTION = "realtime_price_ticks";
export const TIME_SERIES_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const ALERT_RULES_COLLECTION = "alert_rules";
export const ALERT_EVENTS_COLLECTION = "alert_events";
export const ALERT_EVENTS_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export type AlertCondition = "above" | "below";

export interface RealtimeTick {
  symbol: string;
  price: string; // canonical positive decimal VND string
  volume: number; // simulated tick volume (shares)
  ts: string; // ISO-8601 UTC timestamp
  mode: typeof REALTIME_MODE;
  label: typeof REALTIME_TICK_LABEL;
  provider: typeof REALTIME_PROVIDER;
  currency: "VND";
  unit: "VND";
  timezone: typeof REALTIME_TIMEZONE;
  freshness: typeof REALTIME_FRESHNESS;
  sequence: number;
}

export interface TickFeedPort {
  readonly mode: typeof REALTIME_MODE;
  nextBatch(nowIso?: string): RealtimeTick[];
}

export interface AlertRuleRecord {
  _id: ObjectId;
  userId: ObjectId;
  symbol: string;
  condition: AlertCondition;
  thresholdPrice: string;
  cooldownSeconds: number;
  enabled: boolean;
  lastSide: "above" | "below" | "unknown";
  lastTriggeredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicAlertRule {
  id: string;
  symbol: string;
  condition: AlertCondition;
  thresholdPrice: string;
  cooldownSeconds: number;
  enabled: boolean;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertEventRecord {
  _id: ObjectId;
  ruleId: ObjectId;
  userId: ObjectId;
  symbol: string;
  condition: AlertCondition;
  thresholdPrice: string;
  triggeredPrice: string;
  tickTs: Date;
  triggeredAt: Date;
  mode: typeof REALTIME_MODE;
  label: typeof REALTIME_TICK_LABEL;
  freshness: typeof REALTIME_FRESHNESS;
  currency: "VND";
  timezone: typeof REALTIME_TIMEZONE;
}

export interface PublicAlertEvent {
  id: string;
  ruleId: string;
  userId: string;
  symbol: string;
  condition: AlertCondition;
  thresholdPrice: string;
  triggeredPrice: string;
  tickTs: string;
  triggeredAt: string;
  mode: typeof REALTIME_MODE;
  label: typeof REALTIME_TICK_LABEL;
  freshness: typeof REALTIME_FRESHNESS;
  currency: "VND";
  timezone: typeof REALTIME_TIMEZONE;
}

export function toPublicAlertRule(record: AlertRuleRecord): PublicAlertRule {
  return {
    id: record._id.toHexString(),
    symbol: record.symbol,
    condition: record.condition,
    thresholdPrice: record.thresholdPrice,
    cooldownSeconds: record.cooldownSeconds,
    enabled: record.enabled,
    lastTriggeredAt: record.lastTriggeredAt ? record.lastTriggeredAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toPublicAlertEvent(record: AlertEventRecord): PublicAlertEvent {
  return {
    id: record._id.toHexString(),
    ruleId: record.ruleId.toHexString(),
    userId: record.userId.toHexString(),
    symbol: record.symbol,
    condition: record.condition,
    thresholdPrice: record.thresholdPrice,
    triggeredPrice: record.triggeredPrice,
    tickTs: record.tickTs.toISOString(),
    triggeredAt: record.triggeredAt.toISOString(),
    mode: record.mode,
    label: record.label,
    freshness: record.freshness,
    currency: record.currency,
    timezone: record.timezone,
  };
}
