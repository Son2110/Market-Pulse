import { createHash, randomBytes } from "node:crypto";
import { Router, type RequestHandler, type Response } from "express";
import { ObjectId } from "mongodb";
import type { RedisClientType } from "redis";
import { setNoStore } from "../../platform/http/no-store-handler.js";

export const WS_TICKET_TTL_SECONDS = 30;
const RAW_TICKET_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;

export interface WsTicketStorePort {
  saveTicket(ticketHash: string, userId: string, ttlSeconds: number): Promise<void>;
  consumeTicket(ticketHash: string): Promise<string | null>;
}

function hashTicket(rawTicket: string): string {
  return createHash("sha256").update(rawTicket).digest("hex");
}

/** Deterministic in-memory ticket store for unit tests. */
export class InMemoryWsTicketStore implements WsTicketStorePort {
  private readonly tickets = new Map<string, { userId: string; expiresAtMs: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async saveTicket(ticketHash: string, userId: string, ttlSeconds: number): Promise<void> {
    this.tickets.set(ticketHash, { userId, expiresAtMs: this.now() + ttlSeconds * 1000 });
  }

  async consumeTicket(ticketHash: string): Promise<string | null> {
    const entry = this.tickets.get(ticketHash);
    if (!entry) return null;
    this.tickets.delete(ticketHash);
    return entry.expiresAtMs > this.now() ? entry.userId : null;
  }
}

/** Redis-backed single-use ticket store using atomic GETDEL so tickets cannot be replayed. */
export class RedisWsTicketStore implements WsTicketStorePort {
  constructor(private readonly redis: Pick<RedisClientType, "isReady" | "set" | "getDel">) {}

  async saveTicket(ticketHash: string, userId: string, ttlSeconds: number): Promise<void> {
    if (!this.redis.isReady) throw new Error("redis_unavailable");
    await this.redis.set(`mp:ws:ticket:${ticketHash}`, userId, { EX: Math.max(1, Math.trunc(ttlSeconds)) });
  }

  async consumeTicket(ticketHash: string): Promise<string | null> {
    if (!this.redis.isReady) return null;
    try {
      const userId = await this.redis.getDel(`mp:ws:ticket:${ticketHash}`);
      return typeof userId === "string" && userId.length > 0 ? userId : null;
    } catch {
      return null;
    }
  }
}

/** Issues and atomically consumes short-lived one-time WebSocket authentication tickets. */
export class WsTicketService {
  constructor(
    private readonly store: WsTicketStorePort,
    private readonly ttlSeconds = WS_TICKET_TTL_SECONDS,
  ) {}

  async issue(userId: string): Promise<{ ticket: string; expiresInSeconds: number }> {
    const ticket = randomBytes(32).toString("base64url");
    await this.store.saveTicket(hashTicket(ticket), userId, this.ttlSeconds);
    return { ticket, expiresInSeconds: this.ttlSeconds };
  }

  async consume(rawTicket: string | null | undefined): Promise<string | null> {
    if (typeof rawTicket !== "string" || !RAW_TICKET_PATTERN.test(rawTicket)) return null;
    return this.store.consumeTicket(hashTicket(rawTicket));
  }
}

/** Authenticated endpoint POST /api/realtime/ticket issuing single-use 30s WebSocket handshake tickets. */
export function createWsTicketRouter(options: {
  ticketService: WsTicketService;
  authenticate: RequestHandler;
  isReady: () => boolean;
}): Router {
  const router = Router();
  router.use(setNoStore);
  router.post("/ticket", (request, response, next) => {
    if (!options.isReady()) {
      response.status(503).json({ error: "realtime_unavailable" });
      return;
    }
    options.authenticate(request, response, next);
  }, async (_request, response: Response) => {
    const user = response.locals.authenticatedUser as { _id?: unknown } | undefined;
    if (!(user?._id instanceof ObjectId)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    try {
      const issued = await options.ticketService.issue(user._id.toHexString());
      response.status(201).json({ data: issued });
    } catch {
      response.status(503).json({ error: "realtime_unavailable" });
    }
  });
  return router;
}
