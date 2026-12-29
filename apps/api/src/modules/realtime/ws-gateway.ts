import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { createClient, type RedisClientType } from "redis";
import { WebSocket, WebSocketServer } from "ws";
import {
  REALTIME_ALERTS_CHANNEL,
  REALTIME_TICKS_CHANNEL,
  type PublicAlertEvent,
  type RealtimeTick,
} from "./types.js";
import type { WsTicketService } from "./ws-ticket.js";

export const WS_PATH = "/ws";
export const WS_MAX_CONNECTIONS_PER_USER = 5;
export const WS_MAX_PAYLOAD_BYTES = 4096;
export const WS_MAX_SUBSCRIPTIONS_PER_SOCKET = 33;
export const WS_HEARTBEAT_INTERVAL_MS = 30_000;
export const WS_BACKPRESSURE_HIGH_WATER_BYTES = 64 * 1024;
export const WS_BACKPRESSURE_TERMINATE_BYTES = 256 * 1024;

const SYMBOL_PATTERN = /^[A-Z0-9]{1,12}$/;

interface TrackedSocket extends WebSocket {
  isAlive?: boolean;
  userId?: string;
  subscriptions?: Set<string>;
}

export interface WsGatewayStats {
  activeConnections: number;
  droppedBackpressure: number;
  ticksBroadcast: number;
  alertsBroadcast: number;
}

export interface WsGatewayOptions {
  ticketService: WsTicketService;
  redisUrl?: string;
  ticksChannel?: string;
  alertsChannel?: string;
  maxConnectionsPerUser?: number;
  heartbeatIntervalMs?: number;
  highWaterBytes?: number;
  terminateBytes?: number;
}

function rejectUpgrade(socket: Duplex, statusLine: string): void {
  try {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    // ignore broken socket write
  }
  socket.destroy();
}

function parseSymbolList(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > WS_MAX_SUBSCRIPTIONS_PER_SOCKET) return null;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return null;
    const sym = item.trim().toUpperCase();
    if (!SYMBOL_PATTERN.test(sym)) return null;
    out.push(sym);
  }
  return out;
}

/**
 * Stateless WebSocket gateway supporting single-use ticket authentication on HTTP upgrade,
 * Redis Pub/Sub fan-out, per-user connection caps, 30s ping/pong heartbeats, and
 * bufferedAmount backpressure shedding.
 */
export class RealtimeWsGateway {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES });
  private readonly socketsByUser = new Map<string, Set<TrackedSocket>>();
  private readonly ticksChannel: string;
  private readonly alertsChannel: string;
  private readonly maxConnectionsPerUser: number;
  private readonly heartbeatIntervalMs: number;
  private readonly highWaterBytes: number;
  private readonly terminateBytes: number;

  private subscriber: RedisClientType | undefined;
  private pendingSubscriber: RedisClientType | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private upgradeHandler: ((req: IncomingMessage, socket: Duplex, head: Buffer) => void) | undefined;
  private attachedServer: Server | undefined;
  private closing = false;

  private droppedBackpressure = 0;
  private ticksBroadcast = 0;
  private alertsBroadcast = 0;

  constructor(private readonly options: WsGatewayOptions) {
    this.ticksChannel = options.ticksChannel ?? REALTIME_TICKS_CHANNEL;
    this.alertsChannel = options.alertsChannel ?? REALTIME_ALERTS_CHANNEL;
    this.maxConnectionsPerUser = options.maxConnectionsPerUser ?? WS_MAX_CONNECTIONS_PER_USER;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? WS_HEARTBEAT_INTERVAL_MS;
    this.highWaterBytes = options.highWaterBytes ?? WS_BACKPRESSURE_HIGH_WATER_BYTES;
    this.terminateBytes = options.terminateBytes ?? WS_BACKPRESSURE_TERMINATE_BYTES;
  }

  public getStats(): WsGatewayStats {
    return {
      activeConnections: this.wss.clients.size,
      droppedBackpressure: this.droppedBackpressure,
      ticksBroadcast: this.ticksBroadcast,
      alertsBroadcast: this.alertsBroadcast,
    };
  }

  attach(server: Server): void {
    this.attachedServer = server;
    this.upgradeHandler = (request, socket, head) => {
      void this.handleUpgrade(request, socket, head);
    };
    server.on("upgrade", this.upgradeHandler);

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.wss.clients) {
        const tracked = client as TrackedSocket;
        if (tracked.isAlive === false) {
          tracked.terminate();
          continue;
        }
        tracked.isAlive = false;
        try {
          tracked.ping();
        } catch {
          tracked.terminate();
        }
      }
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref?.();
  }

  async connectSubscriber(): Promise<void> {
    if (!this.options.redisUrl || this.closing || this.subscriber || this.pendingSubscriber) return;
    const sub = createClient({ url: this.options.redisUrl, disableOfflineQueue: true });
    sub.on("error", () => undefined);
    this.pendingSubscriber = sub;
    try {
      await sub.connect();
      if (this.closing) {
        sub.destroy();
        return;
      }
      await sub.subscribe(this.ticksChannel, (message) => {
        this.handleTickMessage(message);
      });
      if (this.closing) {
        sub.destroy();
        return;
      }
      await sub.subscribe(this.alertsChannel, (message) => {
        this.handleAlertMessage(message);
      });
      if (this.closing) {
        sub.destroy();
        return;
      }
      this.subscriber = sub;
    } catch (error) {
      sub.destroy();
      throw error;
    } finally {
      if (this.pendingSubscriber === sub) this.pendingSubscriber = undefined;
    }
  }

  private async handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    if (this.closing) {
      rejectUpgrade(socket, "503 Service Unavailable");
      return;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(request.url ?? "/", "http://localhost");
    } catch {
      rejectUpgrade(socket, "400 Bad Request");
      return;
    }
    if (parsedUrl.pathname !== WS_PATH) {
      rejectUpgrade(socket, "404 Not Found");
      return;
    }

    const tickets = parsedUrl.searchParams.getAll("ticket");
    if (tickets.length !== 1) {
      rejectUpgrade(socket, "401 Unauthorized");
      return;
    }
    const userId = await this.options.ticketService.consume(tickets[0]);
    if (this.closing || socket.destroyed) {
      if (!socket.destroyed) rejectUpgrade(socket, "503 Service Unavailable");
      return;
    }
    if (!userId) {
      rejectUpgrade(socket, "401 Unauthorized");
      return;
    }

    const existing = this.socketsByUser.get(userId);
    if (existing && existing.size >= this.maxConnectionsPerUser) {
      rejectUpgrade(socket, "429 Too Many Requests");
      return;
    }

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.registerSocket(ws as TrackedSocket, userId);
    });
  }

  private registerSocket(ws: TrackedSocket, userId: string): void {
    ws.isAlive = true;
    ws.userId = userId;
    ws.subscriptions = new Set();

    let userSet = this.socketsByUser.get(userId);
    if (!userSet) {
      userSet = new Set();
      this.socketsByUser.set(userId, userSet);
    }
    userSet.add(ws);

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("message", (data) => {
      this.handleClientMessage(ws, data);
    });

    ws.on("close", () => {
      const set = this.socketsByUser.get(userId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) this.socketsByUser.delete(userId);
      }
    });

    ws.on("error", () => {
      ws.terminate();
    });

    this.sendSafe(ws, JSON.stringify({ type: "connected", path: WS_PATH }), "alert");
  }

  private handleClientMessage(ws: TrackedSocket, data: WebSocket.RawData): void {
    let parsed: unknown;
    try {
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString("utf8")
        : Buffer.isBuffer(data)
          ? data.toString("utf8")
          : Buffer.from(data).toString("utf8");
      parsed = JSON.parse(text);
    } catch {
      this.sendSafe(ws, JSON.stringify({ type: "error", code: "invalid_message" }), "alert");
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      this.sendSafe(ws, JSON.stringify({ type: "error", code: "invalid_message" }), "alert");
      return;
    }
    const msg = parsed as { type?: unknown; symbols?: unknown };
    if (msg.type === "ping") {
      this.sendSafe(ws, JSON.stringify({ type: "pong" }), "alert");
      return;
    }
    if (msg.type === "subscribe" || msg.type === "unsubscribe") {
      const symbols = parseSymbolList(msg.symbols);
      if (!symbols || !ws.subscriptions) {
        this.sendSafe(ws, JSON.stringify({ type: "error", code: "invalid_symbols" }), "alert");
        return;
      }
      if (msg.type === "subscribe") {
        ws.subscriptions.clear();
        for (const sym of symbols) ws.subscriptions.add(sym);
      } else {
        for (const sym of symbols) ws.subscriptions.delete(sym);
      }
      this.sendSafe(ws, JSON.stringify({ type: "subscribed", symbols: [...ws.subscriptions].sort() }), "alert");
      return;
    }
    this.sendSafe(ws, JSON.stringify({ type: "error", code: "unsupported_type" }), "alert");
  }

  public sendSafe(ws: WebSocket, payload: string, priority: "tick" | "alert"): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > this.terminateBytes) {
      this.droppedBackpressure += 1;
      ws.terminate();
      return false;
    }
    if (priority === "tick" && ws.bufferedAmount > this.highWaterBytes) {
      this.droppedBackpressure += 1;
      return false;
    }
    ws.send(payload);
    return true;
  }

  public broadcastTick(tick: RealtimeTick): void {
    const payload = JSON.stringify({ type: "tick", data: tick });
    for (const client of this.wss.clients) {
      const tracked = client as TrackedSocket;
      if (!tracked.subscriptions?.has(tick.symbol)) continue;
      if (this.sendSafe(tracked, payload, "tick")) {
        this.ticksBroadcast += 1;
      }
    }
  }

  public broadcastAlert(alert: PublicAlertEvent): void {
    const userSockets = this.socketsByUser.get(alert.userId);
    if (!userSockets || userSockets.size === 0) return;
    const payload = JSON.stringify({ type: "alert", data: alert });
    for (const ws of userSockets) {
      if (this.sendSafe(ws, payload, "alert")) {
        this.alertsBroadcast += 1;
      }
    }
  }

  private handleTickMessage(raw: string): void {
    try {
      const tick = JSON.parse(raw) as RealtimeTick;
      if (tick && typeof tick.symbol === "string") this.broadcastTick(tick);
    } catch {
      // ignore malformed pub/sub message
    }
  }

  private handleAlertMessage(raw: string): void {
    try {
      const alert = JSON.parse(raw) as PublicAlertEvent;
      if (alert && typeof alert.userId === "string") this.broadcastAlert(alert);
    } catch {
      // ignore malformed pub/sub message
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
    if (this.attachedServer && this.upgradeHandler) {
      this.attachedServer.off("upgrade", this.upgradeHandler);
      this.upgradeHandler = undefined;
    }
    for (const client of this.wss.clients) {
      try {
        client.terminate();
      } catch {
        // ignore close errors
      }
    }
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    if (this.pendingSubscriber) {
      const pending = this.pendingSubscriber;
      this.pendingSubscriber = undefined;
      try {
        pending.destroy();
      } catch {
        // ignore pending close errors
      }
    }
    if (this.subscriber) {
      const sub = this.subscriber;
      this.subscriber = undefined;
      if (sub.isReady) {
        try {
          await sub.unsubscribe();
          await sub.quit();
        } catch {
          sub.destroy();
        }
      } else {
        try {
          sub.destroy();
        } catch {
          // ignore close errors
        }
      }
    }
    this.socketsByUser.clear();
  }
}
