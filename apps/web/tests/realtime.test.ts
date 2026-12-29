import assert from "node:assert/strict";
import test from "node:test";
import {
  REALTIME_TICK_LABEL,
  fetchRealtimeTicks,
  isAlertEvent,
  isAlertRule,
  isRealtimeTick,
  isRealtimeTicksResponse,
  realtimeWsUrl,
  sparklinePoints,
  type RealtimeTick,
} from "../src/realtime.js";

const sampleTick: RealtimeTick = {
  symbol: "FPT",
  price: "102500",
  volume: 1500,
  ts: "2026-12-29T07:00:00.000Z",
  mode: "synthetic_stream",
  label: REALTIME_TICK_LABEL,
  provider: "marketpulse-synthetic-stream",
  currency: "VND",
  unit: "VND",
  timezone: "Asia/Ho_Chi_Minh",
  freshness: "simulated",
  sequence: 1,
};

test("realtime guards accept valid synthetic stream payloads and reject tampered labels", () => {
  assert.equal(isRealtimeTick(sampleTick), true);
  assert.equal(isRealtimeTick({ ...sampleTick, freshness: "live" }), false);
  assert.equal(isRealtimeTick({ ...sampleTick, price: "-100" }), false);

  assert.equal(isRealtimeTicksResponse({
    data: [sampleTick],
    metadata: {
      symbol: "FPT",
      count: 1,
      mode: "synthetic_stream",
      label: REALTIME_TICK_LABEL,
      provider: "marketpulse-synthetic-stream",
      freshness: "simulated",
      currency: "VND",
      unit: "VND",
      timezone: "Asia/Ho_Chi_Minh",
      windowMinutes: 60,
    },
  }), true);

  assert.equal(isAlertRule({
    id: "r1",
    symbol: "FPT",
    condition: "above",
    thresholdPrice: "103000",
    cooldownSeconds: 60,
    enabled: true,
    lastTriggeredAt: null,
    createdAt: "2026-12-29T07:00:00.000Z",
    updatedAt: "2026-12-29T07:00:00.000Z",
  }), true);

  assert.equal(isAlertEvent({
    id: "e1",
    ruleId: "r1",
    userId: "u1",
    symbol: "FPT",
    condition: "above",
    thresholdPrice: "103000",
    triggeredPrice: "103500",
    tickTs: "2026-12-29T07:00:00.000Z",
    triggeredAt: "2026-12-29T07:00:00.000Z",
    mode: "synthetic_stream",
    label: REALTIME_TICK_LABEL,
    freshness: "simulated",
    currency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
  }), true);
});

test("realtimeWsUrl matches page protocol and sparklinePoints handles flat and rising series", () => {
  assert.equal(realtimeWsUrl("abc", { protocol: "http:", host: "127.0.0.1:5173" }), "ws://127.0.0.1:5173/ws?ticket=abc");
  assert.equal(realtimeWsUrl("abc", { protocol: "https:", host: "example.com" }), "wss://example.com/ws?ticket=abc");
  assert.equal(sparklinePoints([sampleTick]), "");
  const points = sparklinePoints([sampleTick, { ...sampleTick, price: "103500", sequence: 2 }]);
  assert.match(points, /^\d+\.\d+,\d+\.\d+ \d+\.\d+,\d+\.\d+$/);
});

test("fetchRealtimeTicks uses no-store and validates response contract", async () => {
  const payload = {
    data: [sampleTick],
    metadata: {
      symbol: "FPT",
      count: 1,
      mode: "synthetic_stream",
      label: REALTIME_TICK_LABEL,
      provider: "marketpulse-synthetic-stream",
      freshness: "simulated",
      currency: "VND",
      unit: "VND",
      timezone: "Asia/Ho_Chi_Minh",
      windowMinutes: 60,
    },
  };
  const res = await fetchRealtimeTicks("fpt", new AbortController().signal, 30, 60, async () => new Response(JSON.stringify(payload), { status: 200 }));
  assert.equal(res.data.length, 1);
  assert.equal(res.data[0]!.symbol, "FPT");
});
