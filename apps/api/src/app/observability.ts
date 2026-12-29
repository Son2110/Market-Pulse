import { randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler } from "express";
import type { capabilitySnapshot as capabilitySnapshotFn } from "../platform/health/capability-state.js";

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_METRIC_SERIES = 200;

export interface AccessLogEntry {
  event: "http_request";
  ts: string;
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

export interface RealtimeMetricsSnapshot {
  activeConnections: number;
  ticksBroadcast: number;
  alertsBroadcast: number;
  droppedBackpressure: number;
}

export interface ObservabilityOptions {
  /** Optional sink for redacted structured JSON access logs (disabled when omitted). */
  accessLog?: (entry: AccessLogEntry) => void;
  /** Optional capability snapshot reader for dependency readiness gauges on /metrics. */
  capabilitySnapshot?: () => Promise<ReturnType<typeof capabilitySnapshotFn>>;
  /** Optional real-time WebSocket gateway metrics snapshot for Prometheus exposition. */
  realtimeMetrics?: () => RealtimeMetricsSnapshot;
  now?: () => number;
  startedAtMs?: number;
}

interface RouteMetric {
  method: string;
  route: string;
  status: string;
  count: number;
  durationSumMs: number;
}

export function resolveRequestId(raw: string | undefined): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (SAFE_REQUEST_ID.test(trimmed)) return trimmed;
  }
  return randomUUID();
}

function escapePrometheusLabel(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replaceAll("\n", "\\n");
}

function sanitizedLogPath(request: Request): string {
  const raw = request.originalUrl || request.url || "/";
  const withoutQuery = raw.split("?", 1)[0] || "/";
  return withoutQuery.slice(0, 160);
}

function normalizedMetricRoute(request: Request): string {
  const routePath = typeof request.route?.path === "string"
    ? request.route.path
    : Array.isArray(request.route?.path) && typeof request.route.path[0] === "string"
      ? request.route.path[0]
      : null;
  if (!routePath) return "/unmatched";
  const combined = `${request.baseUrl || ""}${routePath}` || "/";
  return combined.startsWith("/") ? combined.slice(0, 120) : `/${combined.slice(0, 119)}`;
}

/** Creates X-Request-Id correlation, redacted JSON access logging, and a zero-dependency Prometheus /metrics router. */
export function createObservability(options: ObservabilityOptions = {}): {
  middleware: RequestHandler;
  metricsRouter: Router;
} {
  const now = options.now ?? (() => Date.now());
  const startedAtMs = options.startedAtMs ?? now();
  const series = new Map<string, RouteMetric>();

  function recordMetric(method: string, route: string, status: number, durationMs: number): void {
    const statusText = String(status);
    let key = `${method}|${route}|${statusText}`;
    let entry = series.get(key);
    if (!entry && series.size >= MAX_METRIC_SERIES) {
      key = "OTHER|/other|other";
      entry = series.get(key);
      if (!entry) {
        entry = { method: "OTHER", route: "/other", status: "other", count: 0, durationSumMs: 0 };
        series.set(key, entry);
      }
    } else if (!entry) {
      entry = { method, route, status: statusText, count: 0, durationSumMs: 0 };
      series.set(key, entry);
    }
    entry.count += 1;
    entry.durationSumMs += durationMs;
  }

  const middleware: RequestHandler = (request, response, next) => {
    const requestId = resolveRequestId(request.get("x-request-id"));
    const started = performance.now();
    response.locals.requestId = requestId;
    response.set("X-Request-Id", requestId);

    response.on("finish", () => {
      const durationMs = Math.max(0, Math.round((performance.now() - started) * 100) / 100);
      const method = (request.method || "GET").toUpperCase();
      const route = normalizedMetricRoute(request);
      recordMetric(method, route, response.statusCode, durationMs);

      if (options.accessLog) {
        options.accessLog({
          event: "http_request",
          ts: new Date(now()).toISOString(),
          requestId,
          method,
          path: sanitizedLogPath(request),
          status: response.statusCode,
          durationMs,
        });
      }
    });

    next();
  };

  const metricsRouter = Router();
  metricsRouter.get("/metrics", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    response.set("Content-Type", "text/plain; version=0.0.4; charset=utf-8");

    const lines: string[] = [
      "# HELP marketpulse_process_uptime_seconds Process uptime in seconds.",
      "# TYPE marketpulse_process_uptime_seconds gauge",
      `marketpulse_process_uptime_seconds ${Math.max(0, (now() - startedAtMs) / 1000).toFixed(3)}`,
      "# HELP marketpulse_http_requests_total Total HTTP requests handled by the API process.",
      "# TYPE marketpulse_http_requests_total counter",
    ];

    const durationSums = new Map<string, { method: string; route: string; sum: number; count: number }>();
    for (const metric of series.values()) {
      const m = escapePrometheusLabel(metric.method);
      const r = escapePrometheusLabel(metric.route);
      const s = escapePrometheusLabel(metric.status);
      lines.push(`marketpulse_http_requests_total{method="${m}",route="${r}",status="${s}"} ${metric.count}`);

      const aggKey = `${metric.method}|${metric.route}`;
      const agg = durationSums.get(aggKey) ?? { method: metric.method, route: metric.route, sum: 0, count: 0 };
      agg.sum += metric.durationSumMs;
      agg.count += metric.count;
      durationSums.set(aggKey, agg);
    }

    lines.push(
      "# HELP marketpulse_http_request_duration_ms_sum Cumulative HTTP request duration in milliseconds.",
      "# TYPE marketpulse_http_request_duration_ms_sum counter",
    );
    for (const agg of durationSums.values()) {
      const m = escapePrometheusLabel(agg.method);
      const r = escapePrometheusLabel(agg.route);
      lines.push(`marketpulse_http_request_duration_ms_sum{method="${m}",route="${r}"} ${agg.sum.toFixed(2)}`);
    }

    lines.push(
      "# HELP marketpulse_http_request_duration_ms_count Total HTTP requests timed in milliseconds.",
      "# TYPE marketpulse_http_request_duration_ms_count counter",
    );
    for (const agg of durationSums.values()) {
      const m = escapePrometheusLabel(agg.method);
      const r = escapePrometheusLabel(agg.route);
      lines.push(`marketpulse_http_request_duration_ms_count{method="${m}",route="${r}"} ${agg.count}`);
    }

    if (options.capabilitySnapshot) {
      try {
        const snapshot = await options.capabilitySnapshot();
        const readyGauges: string[] = [];
        for (const [name, status] of Object.entries(snapshot.capabilities)) {
          if (status === "ready" || status === "unavailable") {
            readyGauges.push(`marketpulse_dependency_ready{capability="${escapePrometheusLabel(name)}"} ${status === "ready" ? 1 : 0}`);
          }
        }
        if (readyGauges.length > 0) {
          lines.push(
            "# HELP marketpulse_dependency_ready Capability readiness state (1=ready, 0=unavailable).",
            "# TYPE marketpulse_dependency_ready gauge",
            ...readyGauges,
          );
        }
      } catch {
        // Keep /metrics available even when dependency probing throws.
      }
    }

    if (options.realtimeMetrics) {
      const rt = options.realtimeMetrics();
      lines.push(
        "# HELP marketpulse_ws_connections_active Active WebSocket connections on this API process.",
        "# TYPE marketpulse_ws_connections_active gauge",
        `marketpulse_ws_connections_active ${rt.activeConnections}`,
        "# HELP marketpulse_realtime_ticks_processed_total Realtime tick frames broadcast over WebSockets.",
        "# TYPE marketpulse_realtime_ticks_processed_total counter",
        `marketpulse_realtime_ticks_processed_total ${rt.ticksBroadcast}`,
        "# HELP marketpulse_realtime_alerts_triggered_total Realtime alert frames delivered over WebSockets.",
        "# TYPE marketpulse_realtime_alerts_triggered_total counter",
        `marketpulse_realtime_alerts_triggered_total ${rt.alertsBroadcast}`,
        "# HELP marketpulse_ws_messages_dropped_backpressure_total Messages dropped or terminated due to WebSocket backpressure.",
        "# TYPE marketpulse_ws_messages_dropped_backpressure_total counter",
        `marketpulse_ws_messages_dropped_backpressure_total ${rt.droppedBackpressure}`,
      );
    }

    response.status(200).send(`${lines.join("\n")}\n`);
  });

  return { middleware, metricsRouter };
}
