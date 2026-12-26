import { hasExactKeys, isSemver, isValidCalendarDate } from "./validation.js";

export interface ObservedRange {
  from: string;
  to: string;
}

export interface ObservedSource {
  provider: "KBS";
  connector: "vnstock";
  connectorVersion: string;
  dependencyVersion: string;
  mode: "observed";
}

export interface ObservedDataset {
  mode: "observed";
  label: "OBSERVED KBS DAILY CANDLES — FRESHNESS UNKNOWN";
  freshness: "unknown";
  sessionCalendar: "unverified";
}

export interface ObservedEquityAsset {
  assetId: string;
  symbol: string;
  assetType: "equity";
  currency: "VND";
  unit: "VND";
  timezone: "Asia/Ho_Chi_Minh";
}

export interface ObservedIndexAsset {
  assetId: "VN:INDEX:VNINDEX";
  symbol: "VNINDEX";
  assetType: "index";
  currency: null;
  unit: "index_point";
  timezone: "Asia/Ho_Chi_Minh";
}

export interface ObservedCandle {
  assetId: string;
  tradingDate: string;
  interval: "1d";
  currency: "VND";
  unit: "VND";
  timezone: "Asia/Ho_Chi_Minh";
  adjustmentBasis: "total_return_adjusted";
  open: string;
  high: string;
  low: string;
  close: string;
  volume: number | null;
  volumeUnit: "shares" | "not_available";
  providerTimeLabel: string;
  timeProvenance: "provider_naive_calendar_label";
  sourceAsOf: null;
  collectedAt: string;
  source: ObservedSource;
  barId: string;
  contentDigest: string;
}

export interface ObservedIndexCandle {
  assetId: "VN:INDEX:VNINDEX";
  tradingDate: string;
  interval: "1d";
  currency: null;
  unit: "index_point";
  timezone: "Asia/Ho_Chi_Minh";
  adjustmentBasis: "not_applicable";
  open: string;
  high: string;
  low: string;
  close: string;
  volume: null;
  volumeUnit: "not_available";
  providerTimeLabel: string;
  timeProvenance: "provider_naive_calendar_label";
  sourceAsOf: null;
  collectedAt: string;
  source: ObservedSource;
  barId: string;
  contentDigest: string;
}

export interface ObservedHistory {
  data: {
    dataset: ObservedDataset;
    asset: ObservedEquityAsset;
    candles: ObservedCandle[];
  };
  meta: {
    status: "available" | "no_data";
    provider: "KBS";
    interval: "1d";
    requestedRange: ObservedRange;
    returnedRange: ObservedRange | null;
    sourceAsOf: null;
    completeness: "unknown";
    selectionSemantics: "per_bar_max_collected_at_utc_microseconds_then_content_digest";
  };
}

export interface ObservedIndexHistory {
  data: {
    dataset: ObservedDataset;
    asset: ObservedIndexAsset;
    candles: ObservedIndexCandle[];
  };
  meta: {
    status: "available" | "no_data";
    provider: "KBS";
    interval: "1d";
    requestedRange: ObservedRange;
    returnedRange: ObservedRange | null;
    sourceAsOf: null;
    completeness: "unknown";
    selectionSemantics: "per_bar_max_collected_at_utc_microseconds_then_content_digest";
  };
}

export interface ObservedLatestWindow {
  data: Pick<ObservedHistory["data"], "dataset" | "asset">;
  meta: {
    status: "available" | "no_data";
    provider: "KBS";
    interval: "1d";
    latestTradingDate: string | null;
    range: ObservedRange | null;
    calendarDays: 30;
    sourceAsOf: null;
    freshness: "unknown";
    completeness: "unknown";
    selectionSemantics: "max_stored_trading_date";
  };
}

export interface ObservedIndexLatestWindow {
  data: Pick<ObservedIndexHistory["data"], "dataset" | "asset">;
  meta: {
    status: "available" | "no_data";
    provider: "KBS";
    interval: "1d";
    latestTradingDate: string | null;
    range: ObservedRange | null;
    calendarDays: 30;
    sourceAsOf: null;
    freshness: "unknown";
    completeness: "unknown";
    selectionSemantics: "max_stored_trading_date";
  };
}

export interface ObservedLatestItem {
  symbol: string;
  asset: ObservedEquityAsset | null;
  candle: ObservedCandle | null;
  previousCandle: ObservedCandle | null;
}

export interface ObservedLatestBatch {
  data: {
    dataset: ObservedDataset | null;
    items: ObservedLatestItem[];
  };
  meta: {
    status: "available" | "no_data";
    provider: "KBS";
    interval: "1d";
    requestedSymbols: string[];
    sourceAsOf: null;
    freshness: "unknown";
    completeness: "unknown";
    selectionSemantics: "per_symbol_max_stored_trading_date";
  };
}

export const OBSERVED_DATASET: ObservedDataset = {
  mode: "observed",
  label: "OBSERVED KBS DAILY CANDLES — FRESHNESS UNKNOWN",
  freshness: "unknown",
  sessionCalendar: "unverified",
};

export const OBSERVED_CANDLE_KEYS: readonly string[] = [
  "assetId",
  "tradingDate",
  "interval",
  "currency",
  "unit",
  "timezone",
  "adjustmentBasis",
  "open",
  "high",
  "low",
  "close",
  "volume",
  "volumeUnit",
  "providerTimeLabel",
  "timeProvenance",
  "sourceAsOf",
  "collectedAt",
  "source",
  "barId",
  "contentDigest",
];

export const OBSERVED_INDEX_CANDLE_KEYS: readonly string[] = OBSERVED_CANDLE_KEYS;

/** Validates an inclusive observed date range of at most 31 days difference (32 calendar dates). */
export function validObservedRange(range: ObservedRange): boolean {
  return isValidCalendarDate(range.from)
    && isValidCalendarDate(range.to)
    && range.from <= range.to
    && (Date.parse(range.to) - Date.parse(range.from)) / 86400_000 <= 31;
}

/** Validates an observed KBS/vnstock source provenance object with semver connector/dependency versions. */
export function isValidObservedSource(value: unknown): value is ObservedSource {
  return hasExactKeys(value, ["provider", "connector", "connectorVersion", "dependencyVersion", "mode"])
    && value.provider === "KBS"
    && value.connector === "vnstock"
    && value.mode === "observed"
    && isSemver(value.connectorVersion)
    && isSemver(value.dependencyVersion);
}
