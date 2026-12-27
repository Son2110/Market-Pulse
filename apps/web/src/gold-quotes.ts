import { hasExactKeys, isValidCalendarDate } from "@marketpulse/contracts/validation";

export type GoldProduct = "gold_bar_sjc" | "plain_ring_9999";
export type GoldProductFilter = "all" | GoldProduct;
export type GoldUnit = "vnd_per_tael" | "vnd_per_chi";

export interface GoldDataset {
  mode: "fixture";
  label: "SYNTHETIC FIXTURE — NOT MARKET DATA";
  freshness: "fixture / unknown";
  timezone: "Asia/Ho_Chi_Minh";
}

export interface GoldQuoteRow {
  assetId: string;
  snapshotId: string;
  provider: "marketpulse-fixture";
  brand: "SJC" | "PNJ";
  product: GoldProduct;
  purity: "999.9";
  region: string | null;
  requestedRegion: string | null;
  quotes: {
    buy: string | null;
    sell: string | null;
    spread: string | null;
    currency: "VND";
    unit: GoldUnit;
  };
  time: {
    sourceAsOf: string | null;
    collectedAt: string;
    referenceDate: string;
    referenceDateType: "source_date" | "collected_date";
    timezone: "Asia/Ho_Chi_Minh";
  };
  qualityFlags: {
    sourceTimestampStatus: "verified" | "unknown";
    regionStatus: "verified" | "unverified" | "not_applicable";
    priceIntegrity: "valid" | "spread_inverted";
  };
  provenance: {
    provider: string;
    originalBuy: string | null;
    originalSell: string | null;
    originalUnit: string;
    conversionFactor: string;
    sourceUrl: string | null;
    adapterVersion: string;
    schemaVersion: string;
  };
  dataset: GoldDataset;
}

export interface GoldReadMetadata {
  status: "available" | "no_data";
  count: number;
  page: number;
  limit: number;
  totalRecords: number;
  totalPages: number;
  hasMore: boolean;
  dataset: GoldDataset;
  freshness: "fixture / unknown";
  completeness: "unknown";
  unit: GoldUnit;
  presentationConversionFactor: "1" | "0.1";
  selectionSemantics: string;
  consistency: string;
  series?: {
    assetId: string;
    provider: "marketpulse-fixture";
    brand: "SJC" | "PNJ";
    product: GoldProduct;
    purity: "999.9";
    region: string | null;
  };
  requestedRange?: { from: string; to: string };
}

export interface GoldReadResponse {
  data: GoldQuoteRow[];
  metadata: GoldReadMetadata;
}

export type GoldErrorKind = "disabled" | "not_found" | "invalid" | "unavailable" | "timeout" | "network" | "response";

export class GoldError extends Error {
  constructor(public readonly kind: GoldErrorKind) {
    super(kind);
  }
}

export function formatGoldProduct(product: GoldProduct, brand?: "SJC" | "PNJ"): string {
  if (product === "gold_bar_sjc") return brand ? `Vàng miếng ${brand}` : "Vàng miếng SJC";
  return brand ? `Nhẫn trơn 999.9 ${brand}` : "Nhẫn trơn 999.9 PNJ";
}

export function formatGoldUnit(unit: GoldUnit): string {
  return unit === "vnd_per_chi" ? "VND / chỉ" : "VND / lượng";
}

export function validGoldDateRange(from: string, to: string): boolean {
  if (!isValidCalendarDate(from) || !isValidCalendarDate(to)) return false;
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  return days >= 0 && days <= 31;
}

export function defaultGoldRange(referenceDate: string): { from: string; to: string } {
  const to = isValidCalendarDate(referenceDate) ? referenceDate : "2026-09-25";
  const fromMs = Date.parse(`${to}T00:00:00Z`) - 14 * 86_400_000;
  const from = new Date(fromMs).toISOString().slice(0, 10);
  return { from, to };
}

export function goldLatestUrl(options: { unit?: GoldUnit; product?: GoldProductFilter } = {}): string {
  const params = new URLSearchParams({ provider: "marketpulse-fixture" });
  if (options.product && options.product !== "all") params.set("product", options.product);
  if (options.unit) params.set("unit", options.unit);
  return `/api/gold/quotes/latest?${params.toString()}`;
}

export function goldHistoryUrl(options: {
  product: GoldProduct;
  brand: "SJC" | "PNJ";
  purity: "999.9";
  region: string | null;
  from: string;
  to: string;
  unit: GoldUnit;
}): string {
  const params = new URLSearchParams({
    provider: "marketpulse-fixture",
    product: options.product,
    brand: options.brand,
    purity: options.purity,
    from: options.from,
    to: options.to,
    unit: options.unit,
  });
  if (options.region) params.set("region", options.region);
  return `/api/gold/quotes/history?${params.toString()}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

function isGoldDataset(value: unknown): value is GoldDataset {
  return hasExactKeys(value, ["mode", "label", "freshness", "timezone"])
    && value.mode === "fixture"
    && value.label === "SYNTHETIC FIXTURE — NOT MARKET DATA"
    && value.freshness === "fixture / unknown"
    && value.timezone === "Asia/Ho_Chi_Minh";
}

function isGoldRow(value: unknown, expectedUnit: GoldUnit): value is GoldQuoteRow {
  if (!isRecord(value) || "contentDigest" in value) return false;
  if (
    typeof value.assetId !== "string"
    || typeof value.snapshotId !== "string"
    || value.provider !== "marketpulse-fixture"
    || (value.brand !== "SJC" && value.brand !== "PNJ")
    || (value.product !== "gold_bar_sjc" && value.product !== "plain_ring_9999")
    || value.purity !== "999.9"
    || !isNullableString(value.region)
    || !isNullableString(value.requestedRegion)
    || !isGoldDataset(value.dataset)
  ) {
    return false;
  }
  const { quotes, time, qualityFlags, provenance } = value;
  if (
    !isRecord(quotes)
    || !isNullableString(quotes.buy)
    || !isNullableString(quotes.sell)
    || !isNullableString(quotes.spread)
    || quotes.currency !== "VND"
    || quotes.unit !== expectedUnit
  ) {
    return false;
  }
  if (
    !isRecord(time)
    || !isNullableString(time.sourceAsOf)
    || typeof time.collectedAt !== "string"
    || typeof time.referenceDate !== "string"
    || !isValidCalendarDate(time.referenceDate)
    || (time.referenceDateType !== "source_date" && time.referenceDateType !== "collected_date")
    || time.timezone !== "Asia/Ho_Chi_Minh"
  ) {
    return false;
  }
  if (
    !isRecord(qualityFlags)
    || (qualityFlags.sourceTimestampStatus !== "verified" && qualityFlags.sourceTimestampStatus !== "unknown")
    || (qualityFlags.regionStatus !== "verified" && qualityFlags.regionStatus !== "unverified" && qualityFlags.regionStatus !== "not_applicable")
    || (qualityFlags.priceIntegrity !== "valid" && qualityFlags.priceIntegrity !== "spread_inverted")
  ) {
    return false;
  }
  return isRecord(provenance)
    && typeof provenance.provider === "string"
    && isNullableString(provenance.originalBuy)
    && isNullableString(provenance.originalSell)
    && typeof provenance.originalUnit === "string"
    && typeof provenance.conversionFactor === "string"
    && isNullableString(provenance.sourceUrl)
    && typeof provenance.adapterVersion === "string"
    && typeof provenance.schemaVersion === "string";
}

export function isGoldReadResponse(value: unknown, expectedUnit: GoldUnit): value is GoldReadResponse {
  if (!isRecord(value) || !Array.isArray(value.data) || !isRecord(value.metadata)) return false;
  const meta = value.metadata;
  const expectedFactor = expectedUnit === "vnd_per_chi" ? "0.1" : "1";
  if (
    (meta.status !== "available" && meta.status !== "no_data")
    || !isGoldDataset(meta.dataset)
    || meta.freshness !== "fixture / unknown"
    || meta.completeness !== "unknown"
    || meta.unit !== expectedUnit
    || meta.presentationConversionFactor !== expectedFactor
    || typeof meta.count !== "number"
    || meta.count !== value.data.length
    || typeof meta.page !== "number"
    || typeof meta.limit !== "number"
    || typeof meta.totalRecords !== "number"
    || typeof meta.totalPages !== "number"
    || typeof meta.hasMore !== "boolean"
    || typeof meta.selectionSemantics !== "string"
    || typeof meta.consistency !== "string"
  ) {
    return false;
  }
  if (meta.status === "no_data" && value.data.length !== 0) return false;
  if (meta.status === "available" && value.data.length === 0) return false;
  return value.data.every(row => isGoldRow(row, expectedUnit));
}

async function fetchGold(
  url: string,
  expectedUnit: GoldUnit,
  isLatest: boolean,
  signal: AbortSignal,
  request: typeof fetch,
  timeoutMs: number,
): Promise<GoldReadResponse> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request(url, {
      signal: AbortSignal.any([signal, timeout.signal]),
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (response.status === 400) throw new GoldError("invalid");
    if (response.status === 404) throw new GoldError(isLatest ? "disabled" : "not_found");
    if (!response.ok) throw new GoldError("unavailable");
    let body: unknown;
    try { body = await response.json(); } catch { throw new GoldError("response"); }
    if (!isGoldReadResponse(body, expectedUnit)) throw new GoldError("response");
    return body;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw new GoldError("timeout");
    if (error instanceof GoldError) throw error;
    throw new GoldError("network");
  } finally {
    clearTimeout(timer);
  }
}

export function fetchGoldLatest(
  options: { unit?: GoldUnit; product?: GoldProductFilter },
  signal: AbortSignal,
  request: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<GoldReadResponse> {
  const unit = options.unit ?? "vnd_per_tael";
  return fetchGold(goldLatestUrl({ ...options, unit }), unit, true, signal, request, timeoutMs);
}

export function fetchGoldHistory(
  options: {
    product: GoldProduct;
    brand: "SJC" | "PNJ";
    purity: "999.9";
    region: string | null;
    from: string;
    to: string;
    unit: GoldUnit;
  },
  signal: AbortSignal,
  request: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<GoldReadResponse> {
  if (!validGoldDateRange(options.from, options.to)) {
    return Promise.reject(new GoldError("invalid"));
  }
  return fetchGold(goldHistoryUrl(options), options.unit, false, signal, request, timeoutMs);
}

export function goldErrorMessage(error: unknown): string {
  switch (error instanceof GoldError ? error.kind : "network") {
    case "disabled":
      return "API đọc giá vàng đang tắt trên máy chủ (cần GOLD_READS_ENABLED=true). Không tự chuyển sang dữ liệu giả cục bộ.";
    case "not_found":
      return "Không tìm thấy chuỗi giá vàng đã chọn trong kho lưu.";
    case "invalid":
      return "Tham số hoặc khoảng ngày chưa hợp lệ (tối đa 32 ngày lịch liên tiếp).";
    case "timeout":
      return "Yêu cầu giá vàng mất nhiều thời gian hơn dự kiến. Vui lòng thử lại.";
    case "response":
      return "Dữ liệu giá vàng trả về chưa đúng định dạng hợp đồng. Vui lòng thử lại.";
    case "unavailable":
      return "Dịch vụ giá vàng tạm thời chưa sẵn sàng. Vui lòng thử lại.";
    default:
      return "Không thể kết nối tới dịch vụ giá vàng. Kiểm tra kết nối và thử lại.";
  }
}
