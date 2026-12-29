import { isPositiveCanonicalDecimal } from "@marketpulse/contracts/validation";
import express, { type Request, type RequestHandler, type Response, Router } from "express";
import { ObjectId } from "mongodb";
import type { AssetCatalogProvider } from "../../market-data.js";
import { setNoStore } from "../../platform/http/no-store-handler.js";
import { DEFAULT_SYMBOL_REGISTRY, type SymbolRegistry } from "../../symbol-registry.js";
import type { AlertRepository } from "./alert-store.js";
import {
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  MAX_ALERT_COOLDOWN_SECONDS,
  MAX_ALERT_RULES_PER_USER,
  MIN_ALERT_COOLDOWN_SECONDS,
  toPublicAlertEvent,
  toPublicAlertRule,
  type AlertCondition,
} from "./types.js";

export interface AlertsApiOptions {
  repository: AlertRepository;
  authenticate: RequestHandler;
  provider?: AssetCatalogProvider;
  registry?: SymbolRegistry;
  isReady: () => boolean;
  now?: () => number;
}

function jsonError(response: Response, status: number, error: string): void {
  response.status(status).json({ error });
}

function requireJson(request: Request, response: Response, next: express.NextFunction): void {
  if (request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    jsonError(response, 415, "unsupported_media_type");
    return;
  }
  next();
}

function validCooldown(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_ALERT_COOLDOWN_SECONDS && value <= MAX_ALERT_COOLDOWN_SECONDS;
}

function parseCreateBody(body: unknown, allowedSymbols: Set<string>): {
  symbol: string;
  condition: AlertCondition;
  thresholdPrice: string;
  cooldownSeconds: number;
} | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const allowedKeys = new Set(["symbol", "condition", "thresholdPrice", "cooldownSeconds"]);
  if (Object.keys(record).some(key => !allowedKeys.has(key))) return null;
  const symbol = typeof record.symbol === "string" ? record.symbol.trim().toUpperCase() : "";
  if (!allowedSymbols.has(symbol)) return null;
  const condition = record.condition;
  if (condition !== "above" && condition !== "below") return null;
  const thresholdPrice = isPositiveCanonicalDecimal(record.thresholdPrice) ? record.thresholdPrice : null;
  if (!thresholdPrice) return null;
  const cooldownSeconds = record.cooldownSeconds === undefined ? DEFAULT_ALERT_COOLDOWN_SECONDS : record.cooldownSeconds;
  if (!validCooldown(cooldownSeconds)) return null;
  return { symbol, condition, thresholdPrice, cooldownSeconds };
}

function parsePatchBody(body: unknown): {
  condition?: AlertCondition;
  thresholdPrice?: string;
  cooldownSeconds?: number;
  enabled?: boolean;
} | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  const allowedKeys = new Set(["condition", "thresholdPrice", "cooldownSeconds", "enabled"]);
  if (keys.length === 0 || keys.some(key => !allowedKeys.has(key))) return null;
  const result: { condition?: AlertCondition; thresholdPrice?: string; cooldownSeconds?: number; enabled?: boolean } = {};
  if (Object.hasOwn(record, "condition")) {
    if (record.condition !== "above" && record.condition !== "below") return null;
    result.condition = record.condition;
  }
  if (Object.hasOwn(record, "thresholdPrice")) {
    if (!isPositiveCanonicalDecimal(record.thresholdPrice)) return null;
    result.thresholdPrice = record.thresholdPrice;
  }
  if (Object.hasOwn(record, "cooldownSeconds")) {
    if (!validCooldown(record.cooldownSeconds)) return null;
    result.cooldownSeconds = record.cooldownSeconds;
  }
  if (Object.hasOwn(record, "enabled")) {
    if (typeof record.enabled !== "boolean") return null;
    result.enabled = record.enabled;
  }
  return result;
}

/** Authenticated CRUD router for user threshold price alerts (/api/alerts) and triggered event history. */
export function createAlertsApi(options: AlertsApiOptions): { router: Router; initialize: () => Promise<void> } {
  const now = options.now ?? Date.now;
  let allowedSymbols: Set<string> | undefined;
  const router = Router();

  router.use(setNoStore);
  router.use((_request, response, next) => {
    if (!allowedSymbols || !options.isReady()) {
      jsonError(response, 503, "not_ready");
      return;
    }
    next();
  });
  router.use(options.authenticate);

  const owner = (response: Response): ObjectId => {
    const user = response.locals.authenticatedUser as { _id?: unknown } | undefined;
    if (!(user?._id instanceof ObjectId)) throw new Error("Missing authenticated principal");
    return user._id;
  };

  router.get("/", async (_request, response) => {
    const rules = await options.repository.listRulesByUser(owner(response));
    response.status(200).json({ data: rules.map(toPublicAlertRule) });
  });

  router.get("/events", async (request, response) => {
    const params = new URL(request.originalUrl, "http://localhost").searchParams;
    for (const key of params.keys()) {
      if (key !== "limit" || params.getAll(key).length !== 1) {
        jsonError(response, 400, "invalid_query");
        return;
      }
    }
    const rawLimit = params.get("limit");
    if (rawLimit !== null && !/^[1-9][0-9]{0,2}$/.test(rawLimit)) {
      jsonError(response, 400, "invalid_query");
      return;
    }
    const limit = rawLimit === null ? 30 : Number(rawLimit);
    if (limit < 1 || limit > 100) {
      jsonError(response, 400, "invalid_query");
      return;
    }
    const events = await options.repository.listEventsByUser(owner(response), limit);
    response.status(200).json({ data: events.map(toPublicAlertEvent) });
  });

  router.post("/", requireJson, express.json({ limit: "8kb", strict: false }), async (request, response) => {
    const parsed = parseCreateBody(request.body, allowedSymbols!);
    if (!parsed) {
      jsonError(response, 400, "invalid_request");
      return;
    }
    const userId = owner(response);
    const count = await options.repository.countRulesByUser(userId);
    if (count >= MAX_ALERT_RULES_PER_USER) {
      jsonError(response, 409, "alert_limit_reached");
      return;
    }
    const created = await options.repository.createRule({
      userId,
      ...parsed,
      now: new Date(now()),
    });
    response.status(201).json({ data: toPublicAlertRule(created) });
  });

  router.patch("/:id", requireJson, express.json({ limit: "8kb", strict: false }), async (request, response) => {
    if (typeof request.params.id !== "string" || !/^[a-f\d]{24}$/iu.test(request.params.id)) {
      jsonError(response, 400, "invalid_request");
      return;
    }
    const parsed = parsePatchBody(request.body);
    if (!parsed) {
      jsonError(response, 400, "invalid_request");
      return;
    }
    const updated = await options.repository.updateRule(
      new ObjectId(request.params.id),
      owner(response),
      { ...parsed, now: new Date(now()) },
    );
    if (!updated) {
      jsonError(response, 404, "not_found");
      return;
    }
    response.status(200).json({ data: toPublicAlertRule(updated) });
  });

  router.delete("/:id", async (request, response) => {
    if (typeof request.params.id !== "string" || !/^[a-f\d]{24}$/iu.test(request.params.id)) {
      jsonError(response, 400, "invalid_request");
      return;
    }
    const deleted = await options.repository.deleteRule(new ObjectId(request.params.id), owner(response));
    if (!deleted) {
      jsonError(response, 404, "not_found");
      return;
    }
    response.status(204).end();
  });

  return {
    router,
    initialize: async () => {
      await options.repository.initialize();
      const symbols = new Set<string>();
      if (options.provider) {
        for (const item of await options.provider.getAssets()) {
          if (item.assetType === "equity") symbols.add(item.symbol);
        }
      }
      for (const profile of (options.registry ?? DEFAULT_SYMBOL_REGISTRY).symbols) {
        if (profile.assetType === "equity") symbols.add(profile.symbol);
      }
      allowedSymbols = symbols;
    },
  };
}
