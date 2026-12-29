import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { WebSocket } from "ws";
import {
  InMemoryWsTicketStore,
  REALTIME_FRESHNESS,
  REALTIME_MODE,
  REALTIME_PROVIDER,
  REALTIME_TICK_LABEL,
  REALTIME_TIMEZONE,
  RealtimeWsGateway,
  WsTicketService,
  type PublicAlertEvent,
  type RealtimeTick,
} from "../src/modules/realtime/index.js";

function sampleTick(symbol: string, price: string, sequence: number): RealtimeTick {
  return {
    symbol,
    price,
    volume: 500,
    ts: "2026-12-29T06:40:00.000Z",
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

function sampleAlert(userId: string, symbol: string): PublicAlertEvent {
  return {
    id: "alert-evt-1",
    ruleId: "rule-1",
    userId,
    symbol,
    condition: "above",
    thresholdPrice: "102000",
    triggeredPrice: "103000",
    tickTs: "2026-12-29T06:40:00.000Z",
    triggeredAt: "2026-12-29T06:40:00.000Z",
    mode: REALTIME_MODE,
    label: REALTIME_TICK_LABEL,
    freshness: REALTIME_FRESHNESS,
    currency: "VND",
    timezone: REALTIME_TIMEZONE,
  };
}

async function openWs(url: string): Promise<{ ws: WebSocket; messages: unknown[] }> {
  const ws = new WebSocket(url);
  const messages: unknown[] = [];
  ws.on("message", (data) => {
    messages.push(JSON.parse(data.toString()));
  });
  await once(ws, "open");
  return { ws, messages };
}

test("WsTicketService enforces single-use consumption and expiration", async () => {
  let nowMs = 1_000_000;
  const service = new WsTicketService(new InMemoryWsTicketStore(() => nowMs), 30);

  const issued = await service.issue("user-a");
  assert.equal(await service.consume(issued.ticket), "user-a");
  assert.equal(await service.consume(issued.ticket), null, "ticket must not be replayable");

  const expiring = await service.issue("user-b");
  nowMs += 31_000;
  assert.equal(await service.consume(expiring.ticket), null, "expired ticket must fail");
  assert.equal(await service.consume("short"), null);
});

test("RealtimeWsGateway authenticates upgrades, isolates symbol & alert delivery, and caps sockets per user", async () => {
  const ticketService = new WsTicketService(new InMemoryWsTicketStore());
  const gateway = new RealtimeWsGateway({ ticketService, maxConnectionsPerUser: 2, heartbeatIntervalMs: 60_000 });
  const server: Server = createServer();
  gateway.attach(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const base = `ws://127.0.0.1:${port}/ws`;

  try {
    // Reject invalid ticket.
    await assert.rejects(
      new Promise<void>((resolve, reject) => {
        const bad = new WebSocket(`${base}?ticket=invalid`);
        bad.on("open", () => { bad.terminate(); resolve(); });
        bad.on("error", reject);
      }),
    );

    const tA1 = (await ticketService.issue("user-a")).ticket;
    const tA2 = (await ticketService.issue("user-a")).ticket;
    const tA3 = (await ticketService.issue("user-a")).ticket;
    const tB1 = (await ticketService.issue("user-b")).ticket;

    const a1 = await openWs(`${base}?ticket=${tA1}`);
    const a2 = await openWs(`${base}?ticket=${tA2}`);
    const b1 = await openWs(`${base}?ticket=${tB1}`);

    // Third socket for user-a exceeds maxConnectionsPerUser: 2 -> rejected (429).
    await assert.rejects(
      new Promise<void>((resolve, reject) => {
        const extra = new WebSocket(`${base}?ticket=${tA3}`);
        extra.on("open", () => { extra.terminate(); resolve(); });
        extra.on("error", reject);
      }),
    );

    a1.ws.send(JSON.stringify({ type: "subscribe", symbols: ["FPT"] }));
    b1.ws.send(JSON.stringify({ type: "subscribe", symbols: ["VCB"] }));
    await new Promise((r) => setTimeout(r, 40));

    gateway.broadcastTick(sampleTick("FPT", "103000", 1));
    gateway.broadcastAlert(sampleAlert("user-a", "FPT"));
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(a1.messages.some((m) => (m as { type?: string }).type === "tick"), true);
    assert.equal(a1.messages.some((m) => (m as { type?: string }).type === "alert"), true);
    assert.equal(a2.messages.some((m) => (m as { type?: string }).type === "alert"), true);
    assert.equal(b1.messages.some((m) => (m as { type?: string }).type === "tick"), false);
    assert.equal(b1.messages.some((m) => (m as { type?: string }).type === "alert"), false);

    assert.equal(gateway.getStats().activeConnections, 3);
    assert.equal(gateway.getStats().ticksBroadcast, 1);
    assert.equal(gateway.getStats().alertsBroadcast, 2);

    a1.ws.terminate();
    a2.ws.terminate();
    b1.ws.terminate();
  } finally {
    await gateway.close();
    server.close();
    await once(server, "close");
  }
});

test("RealtimeWsGateway sheds non-critical ticks under backpressure and terminates stalled sockets", () => {
  const gateway = new RealtimeWsGateway({
    ticketService: new WsTicketService(new InMemoryWsTicketStore()),
    highWaterBytes: 100,
    terminateBytes: 500,
  });
  const sent: string[] = [];
  let terminated = false;
  const fakeSlow = {
    readyState: WebSocket.OPEN,
    bufferedAmount: 200,
    send: (p: string) => sent.push(p),
    terminate: () => { terminated = true; },
  } as unknown as WebSocket;

  assert.equal(gateway.sendSafe(fakeSlow, "{\"type\":\"tick\"}", "tick"), false);
  assert.equal(gateway.sendSafe(fakeSlow, "{\"type\":\"alert\"}", "alert"), true, "alert bypasses soft tick high-water mark");
  assert.equal(sent.length, 1);
  assert.equal(terminated, false);

  (fakeSlow as { bufferedAmount: number }).bufferedAmount = 600;
  assert.equal(gateway.sendSafe(fakeSlow, "{\"type\":\"alert\"}", "alert"), false);
  assert.equal(terminated, true);
  assert.equal(gateway.getStats().droppedBackpressure, 2);
});
