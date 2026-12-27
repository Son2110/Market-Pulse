import { Router } from "express";
import { normalizeSearchText } from "./stock-search.js";
import { DEFAULT_SYMBOL_REGISTRY, type SymbolRegistry } from "./symbol-registry.js";
import { SYNTHETIC_NEWS_CATALOG, type NewsItem } from "./news-catalog.js";

export interface NewsQuery {
  symbol?: string;
  source?: string;
  q?: string;
  limit: number;
}

export interface NewsResponseMetadata {
  status: "available" | "no_data";
  count: number;
  total: number;
  mode: "fixture";
  label: "SYNTHETIC FIXTURE — NOT MARKET DATA";
  freshness: "fixture / unknown";
  timezone: "Asia/Ho_Chi_Minh";
  linkOnly: true;
  sources: string[];
}

export interface NewsResponse {
  data: NewsItem[];
  metadata: NewsResponseMetadata;
}

const ALLOWED_PARAMS = new Set(["symbol", "source", "q", "limit"]);
const FORBIDDEN_FIELDS = ["body", "content", "summary", "excerpt", "fullText"] as const;

function isValidHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function validateNewsItem(item: NewsItem, registry: SymbolRegistry): NewsItem {
  for (const field of FORBIDDEN_FIELDS) {
    if (field in (item as unknown as Record<string, unknown>)) {
      throw new Error("forbidden_news_full_text_field");
    }
  }
  if (!isValidHttpsUrl(item.canonicalUrl)) {
    throw new Error("invalid_news_url");
  }
  if (!Number.isFinite(Date.parse(item.publishedAt))) {
    throw new Error("invalid_news_published_at");
  }
  for (const symbol of item.relatedSymbols) {
    if (!registry.profile(symbol)) {
      throw new Error("unregistered_news_symbol");
    }
  }
  return {
    id: item.id,
    title: item.title,
    sourceName: item.sourceName,
    canonicalUrl: item.canonicalUrl,
    publishedAt: item.publishedAt,
    relatedSymbols: [...item.relatedSymbols],
  };
}

/** Validates GET /api/news query parameters; rejects unknown, duplicate, or malformed values. */
export function parseNewsQuery(
  originalUrl: string,
  registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
): NewsQuery | null {
  const params = new URL(originalUrl, "http://localhost").searchParams;
  for (const [key, value] of params) {
    if (!ALLOWED_PARAMS.has(key) || params.getAll(key).length !== 1 || value === "") {
      return null;
    }
  }
  const result: NewsQuery = { limit: 20 };
  const rawSymbol = params.get("symbol");
  if (rawSymbol !== null) {
    const upper = rawSymbol.toUpperCase();
    if (!registry.profile(upper)) return null;
    result.symbol = upper;
  }
  const rawSource = params.get("source");
  if (rawSource !== null) {
    const trimmed = rawSource.trim();
    if (!trimmed || Array.from(trimmed).length > 100) return null;
    result.source = trimmed;
  }
  const rawQuery = params.get("q");
  if (rawQuery !== null) {
    if (Array.from(rawQuery).length > 100 || !normalizeSearchText(rawQuery)) return null;
    result.q = rawQuery;
  }
  const rawLimit = params.get("limit");
  if (rawLimit !== null) {
    if (!/^[1-9][0-9]?$(?![\s\S])/.test(rawLimit)) return null;
    const parsed = Number(rawLimit);
    if (parsed < 1 || parsed > 50) return null;
    result.limit = parsed;
  }
  return result;
}

/** Serves strictly link-only market news metadata (no full-text body, summary, or excerpt). */
export class NewsService {
  private readonly items: readonly NewsItem[];
  private readonly sources: readonly string[];

  constructor(
    catalog: readonly NewsItem[] = SYNTHETIC_NEWS_CATALOG,
    registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
  ) {
    this.items = catalog
      .map(item => validateNewsItem(item, registry))
      .sort((a, b) => (Date.parse(b.publishedAt) - Date.parse(a.publishedAt)) || a.id.localeCompare(b.id));
    this.sources = [...new Set(this.items.map(item => item.sourceName))].sort((a, b) => a.localeCompare(b, "vi"));
  }

  list(query: NewsQuery): NewsResponse {
    const normalizedQ = query.q ? normalizeSearchText(query.q) : null;
    const matched = this.items.filter(item => {
      if (query.symbol && !item.relatedSymbols.includes(query.symbol)) return false;
      if (query.source && item.sourceName !== query.source) return false;
      if (normalizedQ && !normalizeSearchText(item.title).includes(normalizedQ)) return false;
      return true;
    });
    const data = matched.slice(0, query.limit).map(item => ({
      ...item,
      relatedSymbols: [...item.relatedSymbols],
    }));
    return {
      data,
      metadata: {
        status: data.length > 0 ? "available" : "no_data",
        count: data.length,
        total: matched.length,
        mode: "fixture",
        label: "SYNTHETIC FIXTURE — NOT MARKET DATA",
        freshness: "fixture / unknown",
        timezone: "Asia/Ho_Chi_Minh",
        linkOnly: true,
        sources: [...this.sources],
      },
    };
  }
}

/** Creates the Express router for GET /api/news (fixture-backed link-only metadata). */
export function createNewsRouter(
  service: NewsService,
  registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
): Router {
  const router = Router();
  router.get("/", (request, response) => {
    response.set("Cache-Control", "no-store");
    const query = parseNewsQuery(request.originalUrl, registry);
    if (!query) {
      response.status(400).json({ error: "invalid_query" });
      return;
    }
    response.status(200).json(service.list(query));
  });
  return router;
}
