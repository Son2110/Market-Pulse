import { hasExactKeys } from "@marketpulse/contracts/validation";

export interface NewsItem {
  id: string;
  title: string;
  sourceName: string;
  canonicalUrl: string;
  publishedAt: string;
  relatedSymbols: string[];
}

export interface NewsMetadata {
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
  metadata: NewsMetadata;
}

export type NewsErrorKind = "invalid" | "unavailable" | "timeout" | "network" | "response";

export class NewsError extends Error {
  constructor(public readonly kind: NewsErrorKind) {
    super(kind);
  }
}

const NEWS_ITEM_KEYS = ["id", "title", "sourceName", "canonicalUrl", "publishedAt", "relatedSymbols"] as const;

export function newsUrl(options: { symbol?: string; source?: string; q?: string; limit?: number } = {}): string {
  const params = new URLSearchParams();
  if (options.symbol) params.set("symbol", options.symbol);
  if (options.source) params.set("source", options.source);
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  const query = params.toString();
  return query ? `/api/news?${query}` : "/api/news";
}

function isValidHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNewsItem(value: unknown): value is NewsItem {
  if (!hasExactKeys(value, NEWS_ITEM_KEYS)) return false;
  return typeof value.id === "string" && value.id.length > 0
    && typeof value.title === "string" && value.title.trim().length > 0
    && typeof value.sourceName === "string" && value.sourceName.trim().length > 0
    && isValidHttpsUrl(value.canonicalUrl)
    && typeof value.publishedAt === "string" && Number.isFinite(Date.parse(value.publishedAt))
    && Array.isArray(value.relatedSymbols)
    && value.relatedSymbols.every(symbol => typeof symbol === "string" && /^[A-Z0-9]{1,12}$/.test(symbol));
}

/** Validates a strict link-only news API response, rejecting full-text fields or non-HTTPS URLs. */
export function isNewsResponse(value: unknown): value is NewsResponse {
  if (!isRecord(value) || !Array.isArray(value.data) || !isRecord(value.metadata)) return false;
  const meta = value.metadata;
  if (
    (meta.status !== "available" && meta.status !== "no_data")
    || meta.mode !== "fixture"
    || meta.label !== "SYNTHETIC FIXTURE — NOT MARKET DATA"
    || meta.freshness !== "fixture / unknown"
    || meta.timezone !== "Asia/Ho_Chi_Minh"
    || meta.linkOnly !== true
    || typeof meta.count !== "number"
    || meta.count !== value.data.length
    || typeof meta.total !== "number"
    || meta.total < meta.count
    || !Array.isArray(meta.sources)
    || !meta.sources.every(s => typeof s === "string" && s.trim().length > 0)
  ) {
    return false;
  }
  if (meta.status === "no_data" && value.data.length !== 0) return false;
  if (meta.status === "available" && value.data.length === 0) return false;
  return value.data.every(isNewsItem);
}

export async function fetchNews(
  options: { symbol?: string; source?: string; q?: string; limit?: number },
  signal: AbortSignal,
  request: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<NewsResponse> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request(newsUrl(options), {
      signal: AbortSignal.any([signal, timeout.signal]),
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (response.status === 400) throw new NewsError("invalid");
    if (!response.ok) throw new NewsError("unavailable");
    let body: unknown;
    try { body = await response.json(); } catch { throw new NewsError("response"); }
    if (!isNewsResponse(body)) throw new NewsError("response");
    return body;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw new NewsError("timeout");
    if (error instanceof NewsError) throw error;
    throw new NewsError("network");
  } finally {
    clearTimeout(timer);
  }
}

export function newsErrorMessage(error: unknown): string {
  switch (error instanceof NewsError ? error.kind : "network") {
    case "invalid":
      return "Từ khóa hoặc bộ lọc tin tức chưa hợp lệ. Vui lòng kiểm tra lại.";
    case "timeout":
      return "Tải tin tức mất nhiều thời gian hơn dự kiến. Vui lòng thử lại.";
    case "response":
      return "Dữ liệu tin tức trả về chưa đúng hợp đồng link-only. Vui lòng thử lại.";
    case "unavailable":
      return "Dịch vụ tin tức tạm thời chưa sẵn sàng. Vui lòng thử lại.";
    default:
      return "Không thể kết nối tới dịch vụ tin tức. Kiểm tra kết nối và thử lại.";
  }
}
