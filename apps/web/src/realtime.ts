import { hasExactKeys, isPositiveCanonicalDecimal } from "@marketpulse/contracts/validation";
import { fetchJson } from "./lib/http-client.js";

export const REALTIME_TICK_LABEL = "SYNTHETIC REAL-TIME STREAM — NOT LIVE MARKET DATA";
export type AlertCondition = "above" | "below";

export interface RealtimeTick {
  symbol: string;
  price: string;
  volume: number;
  ts: string;
  mode: "synthetic_stream";
  label: typeof REALTIME_TICK_LABEL;
  provider: "marketpulse-synthetic-stream";
  currency: "VND";
  unit: "VND";
  timezone: "Asia/Ho_Chi_Minh";
  freshness: "simulated";
  sequence: number;
}

export interface RealtimeTicksResponse {
  data: RealtimeTick[];
  metadata: {
    symbol: string;
    count: number;
    mode: "synthetic_stream";
    label: typeof REALTIME_TICK_LABEL;
    provider: "marketpulse-synthetic-stream";
    freshness: "simulated";
    currency: "VND";
    unit: "VND";
    timezone: "Asia/Ho_Chi_Minh";
    windowMinutes: number;
  };
}

export interface AlertRule {
  id: string;
  symbol: string;
  condition: AlertCondition;
  thresholdPrice: string;
  cooldownSeconds: number;
  enabled: boolean;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertEvent {
  id: string;
  ruleId: string;
  userId: string;
  symbol: string;
  condition: AlertCondition;
  thresholdPrice: string;
  triggeredPrice: string;
  tickTs: string;
  triggeredAt: string;
  mode: "synthetic_stream";
  label: typeof REALTIME_TICK_LABEL;
  freshness: "simulated";
  currency: "VND";
  timezone: "Asia/Ho_Chi_Minh";
}

export type RealtimeErrorKind = "disabled" | "unauthorized" | "invalid" | "limit" | "not_found" | "unavailable" | "timeout" | "response" | "network";

export class RealtimeError extends Error {
  constructor(public readonly kind: RealtimeErrorKind) {
    super(kind);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function isRealtimeTick(value: unknown): value is RealtimeTick {
  return hasExactKeys(value, ["symbol", "price", "volume", "ts", "mode", "label", "provider", "currency", "unit", "timezone", "freshness", "sequence"])
    && typeof value.symbol === "string"
    && isPositiveCanonicalDecimal(value.price)
    && typeof value.volume === "number" && Number.isFinite(value.volume) && value.volume >= 0
    && typeof value.ts === "string"
    && value.mode === "synthetic_stream"
    && value.label === REALTIME_TICK_LABEL
    && value.provider === "marketpulse-synthetic-stream"
    && value.currency === "VND"
    && value.unit === "VND"
    && value.timezone === "Asia/Ho_Chi_Minh"
    && value.freshness === "simulated"
    && typeof value.sequence === "number" && Number.isInteger(value.sequence) && value.sequence >= 0;
}

export function isRealtimeTicksResponse(value: unknown): value is RealtimeTicksResponse {
  if (!isRecord(value) || !Array.isArray(value.data) || !isRecord(value.metadata)) return false;
  const meta = value.metadata;
  return meta.mode === "synthetic_stream"
    && meta.label === REALTIME_TICK_LABEL
    && meta.freshness === "simulated"
    && meta.currency === "VND"
    && meta.timezone === "Asia/Ho_Chi_Minh"
    && typeof meta.symbol === "string"
    && typeof meta.count === "number" && meta.count === value.data.length
    && value.data.every(isRealtimeTick);
}

export function isAlertRule(value: unknown): value is AlertRule {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.symbol === "string"
    && (value.condition === "above" || value.condition === "below")
    && isPositiveCanonicalDecimal(value.thresholdPrice)
    && typeof value.cooldownSeconds === "number" && Number.isInteger(value.cooldownSeconds)
    && typeof value.enabled === "boolean"
    && (value.lastTriggeredAt === null || typeof value.lastTriggeredAt === "string")
    && typeof value.createdAt === "string"
    && typeof value.updatedAt === "string";
}

export function isAlertEvent(value: unknown): value is AlertEvent {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.ruleId === "string"
    && typeof value.userId === "string"
    && typeof value.symbol === "string"
    && (value.condition === "above" || value.condition === "below")
    && isPositiveCanonicalDecimal(value.thresholdPrice)
    && isPositiveCanonicalDecimal(value.triggeredPrice)
    && typeof value.tickTs === "string"
    && typeof value.triggeredAt === "string"
    && value.mode === "synthetic_stream"
    && value.label === REALTIME_TICK_LABEL
    && value.freshness === "simulated"
    && value.currency === "VND"
    && value.timezone === "Asia/Ho_Chi_Minh";
}

export function isWsTicketResponse(value: unknown): value is { data: { ticket: string; expiresInSeconds: number } } {
  return isRecord(value)
    && isRecord(value.data)
    && typeof value.data.ticket === "string"
    && value.data.ticket.length >= 32
    && typeof value.data.expiresInSeconds === "number";
}

export function realtimeWsUrl(ticket: string, loc: Pick<Location, "protocol" | "host"> = window.location): string {
  const proto = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${loc.host}/ws?ticket=${encodeURIComponent(ticket)}`;
}

export async function fetchRealtimeTicks(
  symbol: string,
  signal: AbortSignal,
  limit = 30,
  windowMinutes = 60,
  request: typeof fetch = fetch,
): Promise<RealtimeTicksResponse> {
  const params = new URLSearchParams({ limit: String(limit), windowMinutes: String(windowMinutes) });
  return fetchJson<RealtimeTicksResponse, RealtimeError>({
    url: `/api/realtime/ticks/${encodeURIComponent(symbol.toUpperCase())}?${params.toString()}`,
    signal,
    request,
    mapStatusError: (status) => new RealtimeError(status === 404 ? "disabled" : status === 400 ? "invalid" : "unavailable"),
    parseError: () => new RealtimeError("response"),
    timeoutError: () => new RealtimeError("timeout"),
    networkError: () => new RealtimeError("network"),
    isDomainError: (error): error is RealtimeError => error instanceof RealtimeError,
    guard: isRealtimeTicksResponse,
  });
}

async function authedJson<T>(
  url: string,
  token: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
  guard: (body: unknown) => boolean,
): Promise<T> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 10_000);
  try {
    const response = await fetch(url, {
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (response.status === 401) throw new RealtimeError("unauthorized");
    if (response.status === 404) throw new RealtimeError("disabled");
    if (response.status === 409) throw new RealtimeError("limit");
    if (response.status === 400) throw new RealtimeError("invalid");
    if (!response.ok) throw new RealtimeError("unavailable");
    if (response.status === 204) return undefined as T;
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new RealtimeError("response");
    }
    if (!guard(body)) throw new RealtimeError("response");
    return body as T;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout.signal.aborted) throw new RealtimeError("timeout");
    if (error instanceof RealtimeError) throw error;
    throw new RealtimeError("network");
  } finally {
    clearTimeout(timer);
  }
}

export async function issueWsTicket(token: string, signal?: AbortSignal): Promise<{ ticket: string; expiresInSeconds: number }> {
  const res = await authedJson<{ data: { ticket: string; expiresInSeconds: number } }>(
    "/api/realtime/ticket",
    token,
    { method: "POST" },
    signal,
    isWsTicketResponse,
  );
  return res.data;
}

export async function listAlertRules(token: string, signal?: AbortSignal): Promise<AlertRule[]> {
  const res = await authedJson<{ data: AlertRule[] }>(
    "/api/alerts",
    token,
    { method: "GET" },
    signal,
    (body) => isRecord(body) && Array.isArray(body.data) && body.data.every(isAlertRule),
  );
  return res.data;
}

export async function listAlertEvents(token: string, signal?: AbortSignal, limit = 20): Promise<AlertEvent[]> {
  const res = await authedJson<{ data: AlertEvent[] }>(
    `/api/alerts/events?limit=${encodeURIComponent(String(limit))}`,
    token,
    { method: "GET" },
    signal,
    (body) => isRecord(body) && Array.isArray(body.data) && body.data.every(isAlertEvent),
  );
  return res.data;
}

export async function createAlertRule(
  token: string,
  input: { symbol: string; condition: AlertCondition; thresholdPrice: string; cooldownSeconds: number },
): Promise<AlertRule> {
  const res = await authedJson<{ data: AlertRule }>(
    "/api/alerts",
    token,
    { method: "POST", body: JSON.stringify(input) },
    undefined,
    (body) => isRecord(body) && isAlertRule(body.data),
  );
  return res.data;
}

export async function updateAlertRule(
  token: string,
  id: string,
  patch: { enabled?: boolean; thresholdPrice?: string; condition?: AlertCondition; cooldownSeconds?: number },
): Promise<AlertRule> {
  const res = await authedJson<{ data: AlertRule }>(
    `/api/alerts/${encodeURIComponent(id)}`,
    token,
    { method: "PATCH", body: JSON.stringify(patch) },
    undefined,
    (body) => isRecord(body) && isAlertRule(body.data),
  );
  return res.data;
}

export async function deleteAlertRule(token: string, id: string): Promise<void> {
  await authedJson<void>(
    `/api/alerts/${encodeURIComponent(id)}`,
    token,
    { method: "DELETE" },
    undefined,
    () => true,
  );
}

/** Computes SVG polyline coordinates for a compact inline sparkline of tick prices. */
export function sparklinePoints(ticks: readonly RealtimeTick[], width = 120, height = 28): string {
  if (ticks.length < 2) return "";
  const prices = ticks.map((t) => Number(t.price)).filter((n) => Number.isFinite(n) && n > 0);
  if (prices.length < 2) return "";
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min;
  const pad = 2;
  return prices.map((price, index) => {
    const x = pad + (index / (prices.length - 1)) * (width - pad * 2);
    const y = span === 0
      ? height / 2
      : height - pad - ((price - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}

export function realtimeErrorMessage(error: unknown): string {
  switch (error instanceof RealtimeError ? error.kind : "network") {
    case "disabled":
      return "Luồng thời gian thực tổng hợp đang tắt trên máy chủ.";
    case "unauthorized":
      return "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.";
    case "invalid":
      return "Thông tin cảnh báo chưa hợp lệ (kiểm tra mã, ngưỡng giá dương và cooldown 5–86400s).";
    case "limit":
      return "Bạn đã đạt tối đa 20 cảnh báo giá.";
    case "timeout":
      return "Yêu cầu thời gian thực mất quá lâu. Vui lòng thử lại.";
    case "response":
      return "Dữ liệu thời gian thực trả về chưa đúng hợp đồng.";
    case "unavailable":
      return "Dịch vụ thời gian thực tạm thời chưa sẵn sàng.";
    default:
      return "Không thể kết nối tới dịch vụ thời gian thực.";
  }
}
