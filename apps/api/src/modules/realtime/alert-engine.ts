import { compareCanonicalDecimal } from "@marketpulse/contracts/validation";
import type { RedisClientType } from "redis";
import type { AlertRepository } from "./alert-store.js";
import {
  MAX_ALERTS_PER_USER_PER_MINUTE,
  REALTIME_FRESHNESS,
  REALTIME_MODE,
  REALTIME_TICK_LABEL,
  REALTIME_TIMEZONE,
  toPublicAlertEvent,
  type PublicAlertEvent,
  type RealtimeTick,
} from "./types.js";

/** Port abstracting atomic cooldown locks and per-user alert rate limits. */
export interface AlertRateLimiterPort {
  acquireCooldown(ruleId: string, cooldownSeconds: number, nowMs?: number): Promise<boolean>;
  acquireUserQuota(userId: string, maxPerWindow: number, windowSeconds: number, nowMs?: number): Promise<boolean>;
}

/** Deterministic in-memory rate limiter for unit tests and graceful Redis-degraded fallback. */
export class InMemoryAlertRateLimiter implements AlertRateLimiterPort {
  private readonly cooldowns = new Map<string, number>();
  private readonly userWindows = new Map<string, { count: number; expiresAtMs: number }>();

  async acquireCooldown(ruleId: string, cooldownSeconds: number, nowMs = Date.now()): Promise<boolean> {
    const existing = this.cooldowns.get(ruleId);
    if (existing !== undefined && existing > nowMs) return false;
    this.cooldowns.set(ruleId, nowMs + Math.max(1, cooldownSeconds) * 1000);
    return true;
  }

  async acquireUserQuota(userId: string, maxPerWindow: number, windowSeconds: number, nowMs = Date.now()): Promise<boolean> {
    const existing = this.userWindows.get(userId);
    if (!existing || existing.expiresAtMs <= nowMs) {
      this.userWindows.set(userId, { count: 1, expiresAtMs: nowMs + Math.max(1, windowSeconds) * 1000 });
      return true;
    }
    if (existing.count >= maxPerWindow) return false;
    existing.count += 1;
    return true;
  }
}

/** Redis-backed atomic cooldown (SET NX EX) and sliding-minute quota limiter with in-memory fallback. */
export class RedisAlertRateLimiter implements AlertRateLimiterPort {
  private readonly fallback = new InMemoryAlertRateLimiter();

  constructor(private readonly redis: Pick<RedisClientType, "isReady" | "set" | "incr" | "expire">) {}

  async acquireCooldown(ruleId: string, cooldownSeconds: number, nowMs = Date.now()): Promise<boolean> {
    if (!this.redis.isReady) return this.fallback.acquireCooldown(ruleId, cooldownSeconds, nowMs);
    try {
      const result = await this.redis.set(`mp:alert:cd:${ruleId}`, "1", {
        NX: true,
        EX: Math.max(1, Math.trunc(cooldownSeconds)),
      });
      return result === "OK";
    } catch {
      return this.fallback.acquireCooldown(ruleId, cooldownSeconds, nowMs);
    }
  }

  async acquireUserQuota(userId: string, maxPerWindow: number, windowSeconds: number, nowMs = Date.now()): Promise<boolean> {
    if (!this.redis.isReady) return this.fallback.acquireUserQuota(userId, maxPerWindow, windowSeconds, nowMs);
    try {
      const key = `mp:alert:rate:${userId}`;
      const count = await this.redis.incr(key);
      if (count === 1) await this.redis.expire(key, Math.max(1, Math.trunc(windowSeconds)));
      return count <= maxPerWindow;
    } catch {
      return this.fallback.acquireUserQuota(userId, maxPerWindow, windowSeconds, nowMs);
    }
  }
}

/**
 * Edge-triggered threshold alert evaluator using exact decimal comparison (BigInt-safe via @marketpulse/contracts),
 * atomic cooldown locks, and per-user rate limits to prevent alert storms during price oscillation.
 */
export class AlertEngine {
  private readonly maxPerUserPerMinute: number;
  private readonly now: () => number;

  constructor(
    private readonly repository: AlertRepository,
    private readonly rateLimiter: AlertRateLimiterPort,
    options: { maxPerUserPerMinute?: number; now?: () => number } = {},
  ) {
    this.maxPerUserPerMinute = options.maxPerUserPerMinute ?? MAX_ALERTS_PER_USER_PER_MINUTE;
    this.now = options.now ?? (() => Date.now());
  }

  async evaluateTick(tick: RealtimeTick): Promise<PublicAlertEvent[]> {
    const rules = await this.repository.listEnabledRulesBySymbol(tick.symbol);
    if (rules.length === 0) return [];

    const triggered: PublicAlertEvent[] = [];
    const nowMs = this.now();
    const nowDate = new Date(nowMs);
    const tickDate = new Date(tick.ts);

    for (const rule of rules) {
      const cmp = compareCanonicalDecimal(tick.price, rule.thresholdPrice);
      const currentSide: "above" | "below" = rule.condition === "above"
        ? (cmp >= 0 ? "above" : "below")
        : (cmp <= 0 ? "below" : "above");

      const crossed = rule.condition === "above"
        ? (currentSide === "above" && rule.lastSide !== "above")
        : (currentSide === "below" && rule.lastSide !== "below");

      if (!crossed) {
        if (rule.lastSide !== currentSide) {
          await this.repository.updateRuleState(rule._id, currentSide);
        }
        continue;
      }

      const ruleId = rule._id.toHexString();
      const userId = rule.userId.toHexString();
      const cooldownOk = await this.rateLimiter.acquireCooldown(ruleId, rule.cooldownSeconds, nowMs);
      if (!cooldownOk) {
        if (rule.lastSide !== currentSide) await this.repository.updateRuleState(rule._id, currentSide);
        continue;
      }

      const quotaOk = await this.rateLimiter.acquireUserQuota(userId, this.maxPerUserPerMinute, 60, nowMs);
      if (!quotaOk) {
        if (rule.lastSide !== currentSide) await this.repository.updateRuleState(rule._id, currentSide);
        continue;
      }

      await this.repository.updateRuleState(rule._id, currentSide, nowDate);
      const saved = await this.repository.recordEvent({
        ruleId: rule._id,
        userId: rule.userId,
        symbol: rule.symbol,
        condition: rule.condition,
        thresholdPrice: rule.thresholdPrice,
        triggeredPrice: tick.price,
        tickTs: tickDate,
        triggeredAt: nowDate,
        mode: REALTIME_MODE,
        label: REALTIME_TICK_LABEL,
        freshness: REALTIME_FRESHNESS,
        currency: "VND",
        timezone: REALTIME_TIMEZONE,
      });
      triggered.push(toPublicAlertEvent(saved));
    }

    return triggered;
  }
}
