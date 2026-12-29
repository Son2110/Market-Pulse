import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import test from "node:test";
import {
  AlertEngine,
  InMemoryAlertRateLimiter,
  REALTIME_FRESHNESS,
  REALTIME_MODE,
  REALTIME_PROVIDER,
  REALTIME_TICK_LABEL,
  REALTIME_TIMEZONE,
  SyntheticTickFeed,
  type AlertEventRecord,
  type AlertRepository,
  type AlertRuleRecord,
  type RealtimeTick,
} from "../src/modules/realtime/index.js";

function makeTick(symbol: string, price: string, sequence: number, ts = "2026-12-29T06:00:00.000Z"): RealtimeTick {
  return {
    symbol,
    price,
    volume: 1000,
    ts,
    mode: REALTIME_MODE,
    label: REALTIME_TICK_LABEL,
    provider: REALTIME_PROVIDER,
    currency: "VND",
    unit: "VND",
    timezone: REALTIME_TIMEZONE,
    freshness: REALTIME_FRESHNESS,
    sequence,
  };
}

function createInMemoryAlertRepo(): AlertRepository & { rules: AlertRuleRecord[]; events: AlertEventRecord[] } {
  const rules: AlertRuleRecord[] = [];
  const events: AlertEventRecord[] = [];
  return {
    rules,
    events,
    async initialize() {},
    async countRulesByUser(userId) {
      return rules.filter(r => r.userId.equals(userId)).length;
    },
    async listRulesByUser(userId) {
      return rules.filter(r => r.userId.equals(userId));
    },
    async listEnabledRulesBySymbol(symbol) {
      return rules.filter(r => r.enabled && r.symbol === symbol.toUpperCase());
    },
    async createRule(input) {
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
      rules.push(record);
      return record;
    },
    async updateRule(id, userId, input) {
      const rule = rules.find(r => r._id.equals(id) && r.userId.equals(userId));
      if (!rule) return null;
      if (input.condition !== undefined) { rule.condition = input.condition; rule.lastSide = "unknown"; }
      if (input.thresholdPrice !== undefined) { rule.thresholdPrice = input.thresholdPrice; rule.lastSide = "unknown"; }
      if (input.cooldownSeconds !== undefined) rule.cooldownSeconds = input.cooldownSeconds;
      if (input.enabled !== undefined) { rule.enabled = input.enabled; if (input.enabled) rule.lastSide = "unknown"; }
      rule.updatedAt = input.now;
      return rule;
    },
    async deleteRule(id, userId) {
      const idx = rules.findIndex(r => r._id.equals(id) && r.userId.equals(userId));
      if (idx === -1) return false;
      rules.splice(idx, 1);
      return true;
    },
    async updateRuleState(id, lastSide, lastTriggeredAt) {
      const rule = rules.find(r => r._id.equals(id));
      if (!rule) return;
      rule.lastSide = lastSide;
      if (lastTriggeredAt) rule.lastTriggeredAt = lastTriggeredAt;
    },
    async recordEvent(event) {
      const saved: AlertEventRecord = { _id: new ObjectId(), ...event };
      events.push(saved);
      return saved;
    },
    async listEventsByUser(userId, limit) {
      return events.filter(e => e.userId.equals(userId)).slice(-limit).reverse();
    },
  };
}

test("SyntheticTickFeed emits deterministic bounded canonical ticks labeled synthetic_stream", () => {
  const feedA = new SyntheticTickFeed({ symbols: ["FPT", "VCB"], baselines: { FPT: 100_000, VCB: 90_000 }, seed: 42 });
  const feedB = new SyntheticTickFeed({ symbols: ["FPT", "VCB"], baselines: { FPT: 100_000, VCB: 90_000 }, seed: 42 });
  const batchA = feedA.nextBatch("2026-12-29T06:00:00.000Z");
  const batchB = feedB.nextBatch("2026-12-29T06:00:00.000Z");
  assert.deepEqual(batchA, batchB);
  assert.equal(batchA[0]!.mode, "synthetic_stream");
  assert.equal(batchA[0]!.label, REALTIME_TICK_LABEL);
  assert.equal(batchA[0]!.freshness, "simulated");
  for (let i = 0; i < 200; i++) {
    for (const tick of feedA.nextBatch()) {
      const p = Number(tick.price);
      const base = tick.symbol === "FPT" ? 100_000 : 90_000;
      assert.equal(p >= base * 0.85 && p <= base * 1.15, true);
    }
  }
});

test("AlertEngine triggers on edge crossing only and suppresses storms during 500-tick oscillation", async () => {
  const repo = createInMemoryAlertRepo();
  const limiter = new InMemoryAlertRateLimiter();
  let clockMs = Date.parse("2026-12-29T06:00:00.000Z");
  const engine = new AlertEngine(repo, limiter, { maxPerUserPerMinute: 30, now: () => clockMs });
  const userId = new ObjectId();

  await repo.createRule({
    userId,
    symbol: "FPT",
    condition: "above",
    thresholdPrice: "103000",
    cooldownSeconds: 60,
    now: new Date(clockMs),
  });

  // Below threshold -> sets baseline side without triggering.
  assert.equal((await engine.evaluateTick(makeTick("FPT", "102500", 1))).length, 0);
  // Crosses above -> triggers once.
  const first = await engine.evaluateTick(makeTick("FPT", "103000", 2));
  assert.equal(first.length, 1);
  assert.equal(first[0]!.triggeredPrice, "103000");

  // Rapid 500-tick oscillation around threshold within cooldown -> 0 duplicate alerts!
  let extra = 0;
  for (let i = 0; i < 500; i++) {
    clockMs += 50; // 25 seconds total (< 60s cooldown)
    const price = i % 2 === 0 ? "102950" : "103050";
    extra += (await engine.evaluateTick(makeTick("FPT", price, 3 + i))).length;
  }
  assert.equal(extra, 0);
  assert.equal(repo.events.length, 1);

  // After cooldown expires and price drops below then crosses again -> triggers once more.
  clockMs += 61_000;
  assert.equal((await engine.evaluateTick(makeTick("FPT", "102900", 600))).length, 0);
  assert.equal((await engine.evaluateTick(makeTick("FPT", "103100", 601))).length, 1);
  assert.equal(repo.events.length, 2);
});

test("AlertEngine enforces per-user sliding-minute quota across many distinct rules", async () => {
  const repo = createInMemoryAlertRepo();
  const limiter = new InMemoryAlertRateLimiter();
  const clockMs = Date.parse("2026-12-29T06:00:00.000Z");
  const engine = new AlertEngine(repo, limiter, { maxPerUserPerMinute: 3, now: () => clockMs });
  const userId = new ObjectId();

  for (let i = 0; i < 5; i++) {
    await repo.createRule({
      userId,
      symbol: "FPT",
      condition: "below",
      thresholdPrice: String(110_000 + i * 100),
      cooldownSeconds: 60,
      now: new Date(clockMs),
    });
  }

  const triggered = await engine.evaluateTick(makeTick("FPT", "100000", 1));
  assert.equal(triggered.length, 3);
  assert.equal(repo.events.length, 3);
});
