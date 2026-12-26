import { DEFAULT_MARKET_SOURCE } from "./market-source.js";

export interface SearchResult {
  asset: {
    assetId: string;
    symbol: string;
    assetType: "equity";
    exchange?: "HOSE" | "HNX" | "UPCOM";
    currency: "VND";
    unit: "VND";
    timezone: "Asia/Ho_Chi_Minh";
  };
  companyName: string;
  aliases: string[];
  hasData?: boolean;
  reference: { origin?: "curated_reference"; officialSources: string[]; reviewedOn: string };
}

export interface SearchResponse {
  data: SearchResult[];
  meta: FixtureSearchMeta | ObservedSearchMeta;
}

interface FixtureSearchMeta {
    scope: "fixture equities";
    dataset: "fixture / unknown";
    label: "SYNTHETIC FIXTURE — NOT MARKET DATA";
    provider: "marketpulse-fixture";
    asOf: null;
}

export type SearchSource = "fixture" | "observed";
export interface ObservedSearchMeta {
  scope: "stored observed equities"; label: string; provider: "KBS";
  dataset: { mode: "observed"; label: "OBSERVED KBS DAILY CANDLES — FRESHNESS UNKNOWN"; freshness: "unknown"; sessionCalendar: "unverified" } | null;
  sourceAsOf: null; collectedAt: null; freshness: "unknown"; coverage: string[]; availability: "catalog_only"; assetOrigin: "stored_observed_asset";
}
/** Resolves the search source from URL query parameters, falling back to defaultSource. */
export function searchSource(search: string, defaultSource: SearchSource = DEFAULT_MARKET_SOURCE): SearchSource | null {
  const parameters = new URLSearchParams(search);
  const sources = parameters.getAll("source");
  return sources.length === 0 ? defaultSource : sources.length === 1 && (sources[0] === "fixture" || sources[0] === "observed") ? sources[0] : null;
}
/** Builds the search root URL, preserving an explicit source param when overriding defaultSource. */
export function searchRootHref(source: SearchSource, defaultSource: SearchSource = DEFAULT_MARKET_SOURCE): string {
  if (source === "observed") return "/?source=observed";
  return defaultSource === "observed" ? "/?source=fixture" : "/";
}
/** Builds a search URL with query, preserving an explicit source param when overriding defaultSource. */
export function searchHref(query: string, source: SearchSource, defaultSource: SearchSource = DEFAULT_MARKET_SOURCE): string {
  const prefix = source === "observed" || defaultSource === "observed" ? `source=${source}&` : "";
  return `/?${prefix}q=${encodeURIComponent(query)}`;
}

export function queryError(query: string): string | null {
  if (Array.from(query).length > 100) return "Vui lòng nhập tối đa 100 ký tự.";
  if (!query.normalize("NFD").replace(/\p{M}/gu, "").trim()) {
    return "Vui lòng nhập mã cổ phiếu hoặc tên doanh nghiệp.";
  }
  return null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonblank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validSource(value: unknown): value is string {
  if (!nonblank(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validDate(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isSearchResponse(value: unknown): value is SearchResponse {
  if (!record(value) || !record(value.meta) || !Array.isArray(value.data)) return false;
  const meta = value.meta;
  if (meta.scope !== "fixture equities" || meta.dataset !== "fixture / unknown"
    || meta.label !== "SYNTHETIC FIXTURE — NOT MARKET DATA"
    || meta.provider !== "marketpulse-fixture" || meta.asOf !== null || value.data.length > 10) return false;
  const ids = new Set<string>();
  return value.data.every((result: unknown) => {
    if (!record(result) || !record(result.asset) || !record(result.reference)) return false;
    const asset = result.asset;
    const reference = result.reference;
    if (typeof asset.symbol !== "string" || !/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(asset.symbol)
      || !["HOSE", "HNX", "UPCOM"].includes(String(asset.exchange))
      || asset.assetId !== `VN:${asset.exchange}:${asset.symbol}`
      || asset.assetType !== "equity" || asset.currency !== "VND" || asset.unit !== "VND"
      || asset.timezone !== "Asia/Ho_Chi_Minh" || ids.has(String(asset.assetId))) return false;
    ids.add(String(asset.assetId));
    return nonblank(result.companyName)
      && Array.isArray(result.aliases) && result.aliases.every(nonblank)
      && Array.isArray(reference.officialSources) && reference.officialSources.length > 0
      && reference.officialSources.every(validSource) && validDate(reference.reviewedOn);
  });
}

/** Validates a stored observed catalog search response against coverage, provenance, and asset invariants. */
export function isObservedSearchResponse(value: unknown): value is SearchResponse {
  if (!record(value) || !record(value.meta) || !Array.isArray(value.data)) return false;
  const meta = value.meta;
  if (!Array.isArray(meta.coverage) || meta.coverage.length === 0 || meta.coverage.length > 64
    || !meta.coverage.every((symbol): symbol is string => typeof symbol === "string" && /^[A-Z0-9]{1,12}$/.test(symbol) && symbol !== "VNINDEX")
    || new Set(meta.coverage).size !== meta.coverage.length) return false;
  const coverage = new Set(meta.coverage);
  if (meta.scope !== "stored observed equities" || meta.label !== `STORED OBSERVED ASSET CATALOG — COVERAGE LIMITED TO ${meta.coverage.join(", ")}`
    || meta.provider !== "KBS" || meta.sourceAsOf !== null || meta.collectedAt !== null || meta.freshness !== "unknown"
    || meta.availability !== "catalog_only" || meta.assetOrigin !== "stored_observed_asset" || value.data.length > meta.coverage.length) return false;
  const dataset = meta.dataset;
  const hasStoredHit = value.data.some((item: unknown) => record(item) && (item.hasData === undefined || item.hasData === true));
  if (dataset === null ? hasStoredHit : !record(dataset) || dataset.mode !== "observed"
    || dataset.label !== "OBSERVED KBS DAILY CANDLES — FRESHNESS UNKNOWN" || dataset.freshness !== "unknown" || dataset.sessionCalendar !== "unverified") return false;
  const symbols = new Set<string>();
  return value.data.every((item: unknown) => {
    if (!record(item) || !record(item.asset) || !record(item.reference) || item.reference.origin !== "curated_reference") return false;
    if (item.hasData !== undefined && typeof item.hasData !== "boolean") return false;
    const asset = item.asset;
    const match = typeof asset.assetId === "string" ? /^VN:(HOSE|HNX|UPCOM):([A-Z0-9]{1,12})$/.exec(asset.assetId) : null;
    if (Object.keys(asset).sort().join(",") !== "assetId,assetType,currency,symbol,timezone,unit"
      || !match || asset.symbol !== match[2] || !coverage.has(match[2]) || symbols.has(match[2])) return false;
    symbols.add(match[2]);
    return isSearchResponse({ data: [{ ...item, asset: { ...asset, exchange: match[1] } }],
      meta: { scope: "fixture equities", dataset: "fixture / unknown", label: "SYNTHETIC FIXTURE — NOT MARKET DATA", provider: "marketpulse-fixture", asOf: null } });
  });
}

export type SearchErrorKind = "invalid" | "unavailable" | "timeout" | "network" | "response";

export class SearchError extends Error {
  constructor(public readonly kind: SearchErrorKind) {
    super(kind);
  }
}

export async function fetchSearch(
  query: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
  timeoutMs = 10_000,
  source: SearchSource = "fixture",
): Promise<SearchResponse> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request(`/api/${source === "observed" ? "observed/" : ""}assets/search?q=${encodeURIComponent(query)}`, {
      signal: AbortSignal.any([signal, timeout.signal]),
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (response.status === 400) throw new SearchError("invalid");
    if (!response.ok) throw new SearchError("unavailable");
    let body: unknown;
    try { body = await response.json(); } catch { throw new SearchError("response"); }
    if (!(source === "observed" ? isObservedSearchResponse(body) : isSearchResponse(body))) throw new SearchError("response");
    return body as SearchResponse;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw new SearchError("timeout");
    if (error instanceof SearchError) throw error;
    throw new SearchError("network");
  } finally {
    clearTimeout(timer);
  }
}

export function errorMessage(error: unknown): string {
  switch (error instanceof SearchError ? error.kind : "network") {
    case "invalid": return "Nội dung tìm kiếm chưa hợp lệ. Vui lòng nhập từ 1 đến 100 ký tự.";
    case "timeout": return "Tìm kiếm mất nhiều thời gian hơn dự kiến. Vui lòng thử lại.";
    case "response": return "Chưa thể đọc thông tin doanh nghiệp. Vui lòng thử lại.";
    case "unavailable": return "Tìm kiếm tạm thời chưa sẵn sàng. Vui lòng thử lại.";
    default: return "Không thể kết nối để tìm kiếm. Kiểm tra kết nối và thử lại.";
  }
}
