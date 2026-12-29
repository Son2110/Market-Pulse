import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { createClient } from "redis";
import { WebSocket } from "ws";
import { readConfig } from "../src/config.js";
import {
  REALTIME_FRESHNESS,
  REALTIME_MODE,
  REALTIME_PROVIDER,
  REALTIME_TICK_LABEL,
  REALTIME_TIMEZONE,
  RealtimeWsGateway,
  RedisWsTicketStore,
  WsTicketService,
  type RealtimeTick,
} from "../src/modules/realtime/index.js";

test("RealtimeWsGateway consumes single-use Redis GETDEL tickets and fans out Redis Pub/Sub ticks", async (t) => {
  const config = readConfig();
  const redis = createClient({ url: config.redisUrl, socket: { connectTimeout: 1500 } });
  const publisher = createClient({ url: config.redisUrl, socket: { connectTimeout: 1500 } });
  redis.on("error", () => undefined);
  publisher.on("error", () => undefined);

  let connected = false;
  let gateway: RealtimeWsGateway | undefined;
  let server: Server | undefined;
  const suffix = randomUUID().slice(0, 8);
  const ticksChannel = `mp:test:ws:ticks:${suffix}`;
  const alertsChannel = `mp:test:ws:alerts:${suffix}`;

  try {
    try {
      await redis.connect();
      await publisher.connect();
      connected = true;
    } catch {
      t.skip("Redis unavailable in this environment");
      return;
    }

    const ticketService = new WsTicketService(new RedisWsTicketStore(redis));
    gateway = new RealtimeWsGateway({ ticketService, redisUrl: config.redisUrl, ticksChannel, alertsChannel });
    server = createServer();
    gateway.attach(server);
    await gateway.connectSubscriber();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as { port: number };

    const { ticket } = await ticketService.issue("user-redis-1");
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?ticket=${ticket}`);
    const received: unknown[] = [];
    ws.on("message", (data) => received.push(JSON.parse(data.toString())));
    await once(ws, "open");

    // Replaying the same ticket over Redis GETDEL must fail.
    assert.equal(await ticketService.consume(ticket), null);

    ws.send(JSON.stringify({ type: "subscribe", symbols: ["FPT"] }));
    await new Promise((r) => setTimeout(r, 50));

    const tick: RealtimeTick = {
      symbol: "FPT",
      price: "104500",
      volume: 2000,
      ts: new Date().toISOString(),
      mode: REALTIME_MODE,
      label: REALTIME_TICK_LABEL,
      provider: REALTIME_PROVIDER,
      currency: "VND",
      unit: "VND",
      timezone: REALTIME_TIMEZONE,
      freshness: REALTIME_FRESHNESS,
      sequence: 1,
    };
    await publisher.publish(ticksChannel, JSON.stringify(tick));

    const deadline = Date.now() + 4_000;
    while (Date.now() < deadline && !received.some((m) => (m as { type?: string }).type === "tick")) {
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.equal(received.some((m) => (m as { type?: string; data?: { price?: string } }).type === "tick" && (m as { data?: { price?: string } }).data?.price === "104500"), true);
    ws.terminate();
  } finally {
    await gateway?.close().catch(() => undefined);
    if (server?.listening) {
      server.close();
      await once(server, "close");
    }
    if (connected) {
      await Promise.allSettled([
        publisher.quit().catch(() => publisher.destroy()),
        redis.quit().catch(() => redis.destroy()),
      ]);
    } else {
      if (publisher.isOpen) publisher.destroy();
      if (redis.isOpen) redis.destroy();
    }
  }
});
