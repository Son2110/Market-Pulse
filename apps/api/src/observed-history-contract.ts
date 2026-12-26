import type { ObservedCandle as ContractObservedCandle, ObservedDataset, ObservedEquityAsset, ObservedLatestBatch } from "@marketpulse/contracts/observed";
import { isValidCalendarDate } from "@marketpulse/contracts/validation";
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Decimal } from "decimal.js";
import { collectedOrder, observedContent, type Dataset, type ObservedAsset, type ObservedCandle } from "./ingestion-contract.js";
import { canonicalJson, digest, type Json } from "./platform/contracts/json.js";
import { DEFAULT_SYMBOL_REGISTRY, type SymbolRegistry } from "./symbol-registry.js";

export interface ObservedHistoryRange { from: string; to: string }
export interface ObservedLatestWindowResponse {
  data: Pick<ObservedHistoryResponse["data"], "dataset" | "asset">;
  meta: { status: "available" | "no_data"; provider: "KBS"; interval: "1d";
    latestTradingDate: string | null; range: ObservedHistoryRange | null; calendarDays: 30;
    sourceAsOf: null; freshness: "unknown"; completeness: "unknown"; selectionSemantics: "max_stored_trading_date" };
}

export const MAX_OBSERVED_LATEST_SYMBOLS = 33;

const LATEST_SYMBOL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

/** Parses and validates `symbols=...` for batch observed latest reads against registered equity profiles. */
export function parseObservedLatestQuery(originalUrl: string, registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): string[] | null {
  const parameters = new URL(originalUrl, "http://localhost").searchParams;
  const keys = [...parameters.keys()];
  if (keys.length !== 1 || keys[0] !== "symbols" || parameters.getAll("symbols").length !== 1) return null;
  const raw = parameters.get("symbols");
  if (!raw) return null;
  const tokens = raw.split(",");
  if (tokens.length < 1 || tokens.length > MAX_OBSERVED_LATEST_SYMBOLS) return null;
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const token of tokens) {
    if (!token || !LATEST_SYMBOL_PATTERN.test(token)) return null;
    const symbol = token.toUpperCase();
    if (seen.has(symbol)) return null;
    const profile = registry.profile(symbol);
    if (!profile || profile.assetType !== "equity") return null;
    seen.add(symbol);
    normalized.push(symbol);
  }
  return normalized;
}

/** Validates stored observed assets and latest candles and constructs the batch latest response envelope. */
export function observedLatestBatchResponse(
  symbols: readonly string[],
  assetsById: ReadonlyMap<string, unknown>,
  candlesByAssetId: ReadonlyMap<string, readonly unknown[]>,
  registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
): ObservedLatestBatch {
  for (const assetId of candlesByAssetId.keys()) {
    if (!assetsById.has(assetId)) invalid();
  }
  let dataset: ObservedDataset | null = null;
  let hasCandle = false;
  const items = symbols.map(symbol => {
    const profile = registry.profile(symbol);
    if (!profile || profile.assetType !== "equity") invalid();
    const assetDoc = assetsById.get(profile.assetId);
    if (!assetDoc) {
      if (candlesByAssetId.has(profile.assetId)) invalid();
      return { symbol, asset: null, candle: null, previousCandle: null };
    }
    const validated = validatedObservedAsset(symbol, assetDoc, registry);
    dataset ??= validated.dataset as unknown as ObservedDataset;
    const candleDocs = candlesByAssetId.get(profile.assetId);
    if (!candleDocs) {
      return { symbol, asset: validated.asset as unknown as ObservedEquityAsset, candle: null, previousCandle: null };
    }
    if (candleDocs.length < 1 || candleDocs.length > 2) invalid();
    const latestDoc = candleDocs[0]!;
    const tradingDate = object(object(latestDoc).record).tradingDate;
    if (typeof tradingDate !== "string" || !validObservedDate(tradingDate)) invalid();
    const history = observedHistoryResponse(symbol, { from: tradingDate, to: tradingDate }, assetDoc, [latestDoc], registry);
    const candle = history.data.candles[0];
    if (!candle) invalid();
    let previousCandle: ContractObservedCandle | null = null;
    if (candleDocs.length === 2) {
      const prevDoc = candleDocs[1]!;
      const prevDate = object(object(prevDoc).record).tradingDate;
      // Validate independently so a gap exceeding 31 calendar days still passes.
      if (typeof prevDate !== "string" || !validObservedDate(prevDate) || prevDate >= tradingDate) invalid();
      const prevHistory = observedHistoryResponse(symbol, { from: prevDate, to: prevDate }, assetDoc, [prevDoc], registry);
      const prev = prevHistory.data.candles[0];
      if (!prev) invalid();
      previousCandle = prev as unknown as ContractObservedCandle;
    }
    hasCandle = true;
    return {
      symbol,
      asset: history.data.asset as unknown as ObservedEquityAsset,
      candle: candle as unknown as ContractObservedCandle,
      previousCandle,
    };
  });
  return {
    data: { dataset, items },
    meta: {
      status: hasCandle ? "available" : "no_data",
      provider: "KBS",
      interval: "1d",
      requestedSymbols: [...symbols],
      sourceAsOf: null,
      freshness: "unknown",
      completeness: "unknown",
      selectionSemantics: "per_symbol_max_stored_trading_date",
    },
  };
}

export function latestObservedRange(to: string): ObservedHistoryRange {
  if (!validObservedDate(to)) throw new Error("observed_history_invalid_storage");
  const start = Math.max(Date.parse("0001-01-01"), Date.parse(to) - 29 * 86400_000);
  return { from: new Date(start).toISOString().slice(0, 10), to };
}
export interface ObservedHistoryResponse {
  data: { dataset: Dataset; asset: ObservedAsset; candles: ObservedCandle[] };
  meta: {
    status: "available" | "no_data"; provider: "KBS"; interval: "1d";
    requestedRange: ObservedHistoryRange; returnedRange: ObservedHistoryRange | null;
    sourceAsOf: null; completeness: "unknown";
    selectionSemantics: "per_bar_max_collected_at_utc_microseconds_then_content_digest";
  };
}

export function validObservedDate(value: string): boolean {
  return isValidCalendarDate(value);
}

export function parseObservedHistoryQuery(originalUrl: string): ObservedHistoryRange | null {
  const parameters = new URL(originalUrl, "http://localhost").searchParams;
  for (const key of parameters.keys()) if (!["from", "to", "interval"].includes(key) || parameters.getAll(key).length !== 1) return null;
  const from = parameters.get("from"); const to = parameters.get("to"); const interval = parameters.get("interval");
  if (!from || !to || !validObservedDate(from) || !validObservedDate(to) || (interval !== null && interval !== "1d")) return null;
  const days = (Date.parse(to) - Date.parse(from)) / 86400_000;
  return days >= 0 && days <= 31 ? { from, to } : null;
}

const schema = JSON.parse(readFileSync(new URL("../../../packages/schemas/observed-candles-v2.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv2020({ strict: true });
ajv.addFormat("date", validObservedDate);
ajv.addFormat("date-time", (value: string) => { try { collectedOrder(value); return true; } catch { return false; } });
ajv.addSchema(schema);
const assetShape = ajv.compile({ $ref: `${schema.$id}#/$defs/asset` });
const candleShape = ajv.compile({ $ref: `${schema.$id}#/$defs/candle` });
const datasetShape = ajv.compile(schema.properties.dataset);
const assetFields = Object.keys(schema.$defs.asset.properties) as string[];
const candleFields = Object.keys(schema.$defs.candle.properties) as string[];
const datasetFields = Object.keys(schema.properties.dataset.properties) as string[];
const sourceFields = Object.keys(schema.$defs.candle.properties.source.properties) as string[];
const projection = (fields: string[], prefix: string) => Object.fromEntries(fields.map(field => [`${prefix}.${field}`, 1]));
export const observedAssetProjection = { _id: 0, schemaVersion: 1, rowDigest: 1, ...projection(datasetFields, "dataset"), ...projection(assetFields, "record") };
export const observedCandleProjection = {
  _id: 0, schemaVersion: 1, barId: 1, contentDigest: 1, collectedAt: 1, collectedOrder: 1,
  ...projection(datasetFields, "dataset"), ...projection(candleFields.filter(field => field !== "source"), "record"), ...projection(sourceFields, "record.source"),
};

function invalid(): never { throw new Error("observed_history_invalid_storage"); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function pick(value: unknown, fields: string[]): Record<string, Json> {
  const input = object(value);
  return Object.fromEntries(fields.map(field => [field, input[field]])) as Record<string, Json>;
}

/** Validates a stored observed asset document against the registered symbol profile and row digest. */
export function validatedObservedAsset(symbol: string, assetDocument: unknown, registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): { asset: ObservedAsset; dataset: Dataset } {
  const storedAsset = object(assetDocument);
  const asset = pick(storedAsset.record, assetFields) as ObservedAsset;
  const dataset = pick(storedAsset.dataset, datasetFields) as Dataset;
  const profile = registry.profile(symbol); if (!profile) return invalid();
  const expected = { assetId: profile.assetId, symbol, assetType: profile.assetType, currency: profile.currency, unit: profile.unit, timezone: "Asia/Ho_Chi_Minh" };
  if (storedAsset.schemaVersion !== "2.0.0" || !assetShape(asset) || !datasetShape(dataset)
    || canonicalJson(asset) !== canonicalJson(expected) || storedAsset.rowDigest !== digest(asset)) invalid();
  return { asset, dataset };
}

// Only the explicit public contract is projected; internal delivery/storage fields never escape.
/** Validates stored observed asset and candle documents and constructs the public history response envelope. */
export function observedHistoryResponse(
  symbol: string,
  range: ObservedHistoryRange,
  assetDocument: unknown,
  documents: unknown[],
  registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
): ObservedHistoryResponse {
  const { asset, dataset } = validatedObservedAsset(symbol, assetDocument, registry);
  const adjustmentBasis = registry.profile(symbol)!.adjustmentBasis;
  if (documents.length > 32) invalid();
  let previous = "";
  const candles = documents.map(document => {
    const stored = object(document);
    const row = pick(stored.record, candleFields) as ObservedCandle;
    row.source = pick(row.source, sourceFields) as ObservedCandle["source"];
    if (stored.schemaVersion !== "2.0.0" || !datasetShape(stored.dataset) || canonicalJson(stored.dataset as Json) !== canonicalJson(dataset) || !candleShape(row)) invalid();
    if (["assetId", "currency", "unit", "timezone"].some(key => row[key] !== asset[key])
      || row.adjustmentBasis !== adjustmentBasis || row.tradingDate < range.from || row.tradingDate > range.to || row.tradingDate <= previous) invalid();
    const validVolume = asset.assetType === "index"
      ? row.volume === null && row.volumeUnit === "not_available"
      : (row.volume === null && row.volumeUnit === "not_available")
        || (typeof row.volume === "number" && Number.isSafeInteger(row.volume) && row.volume >= 0 && row.volumeUnit === "shares");
    if (!validVolume) invalid();
    previous = row.tradingDate;
    const label = row.providerTimeLabel as string;
    try { collectedOrder(`${label.replace(" ", "T")}${label.length === 16 ? ":00" : ""}Z`); } catch { invalid(); }
    if (label.slice(0, 10) !== row.tradingDate || stored.collectedAt !== row.collectedAt || stored.collectedOrder !== collectedOrder(row.collectedAt)
      || stored.barId !== row.barId || stored.contentDigest !== row.contentDigest
      || row.barId !== digest(["KBS", row.assetId, row.interval, row.tradingDate, row.adjustmentBasis]) || row.contentDigest !== digest(observedContent(row))) invalid();
    const [open, high, low, close] = [row.open, row.high, row.low, row.close].map(value => new Decimal(value as string)) as [Decimal, Decimal, Decimal, Decimal];
    if ([open, high, low, close].some(value => value.lte(0)) || low.gt(open) || low.gt(close) || high.lt(open) || high.lt(close)) invalid();
    return row;
  });
  return {
    data: { dataset, asset, candles },
    meta: {
      status: candles.length ? "available" : "no_data", provider: "KBS", interval: "1d", requestedRange: range,
      returnedRange: candles.length ? { from: candles[0]!.tradingDate, to: candles.at(-1)!.tradingDate } : null,
      sourceAsOf: null, completeness: "unknown", selectionSemantics: "per_bar_max_collected_at_utc_microseconds_then_content_digest",
    },
  };
}
