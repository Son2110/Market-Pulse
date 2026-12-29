import express, { type ErrorRequestHandler, type Express, type RequestHandler, type Router } from "express";
import { isMongoDependencyError } from "../platform/dependencies/dependency-status.js";
import { createHealthRouter, type HealthChecks, type HealthRouterOptions } from "./health-router.js";
import { createObservability, type AccessLogEntry, type RealtimeMetricsSnapshot } from "./observability.js";

export type { AccessLogEntry, HealthChecks, RealtimeMetricsSnapshot };

export interface HealthOptions extends HealthRouterOptions {
  accessLog?: (entry: AccessLogEntry) => void;
  realtimeMetrics?: () => RealtimeMetricsSnapshot;
  beforeMongoRoute?: () => Promise<void>;
  onMongoDependencyError?: () => void;
  authRouter?: Router;
  stockSearchRouter?: Router;
  dailyHistoryRouter?: Router;
  watchlistRouter?: Router;
  ingestionRouter?: Router;
  observedHistoryRouter?: Router;
  observedSearchRouter?: Router;
  goldReadRouter?: Router;
  newsRouter?: Router;
  alertsRouter?: Router;
  realtimeRouter?: Router;
  wsTicketRouter?: Router;
}

/** Composes the Express HTTP application with health probes, domain routers, and sanitized error handling. */
export function createApp({
  checks,
  timeoutMs = 1000,
  maxInFlightProbes = 4,
  applicationReady = () => true,
  capabilitySnapshot,
  fixtureReady,
  mongoCapabilityReady,
  ingestionCapabilityReady,
  beforeMongoRoute,
  onMongoDependencyError,
  authRouter,
  stockSearchRouter,
  dailyHistoryRouter,
  watchlistRouter,
  ingestionRouter,
  observedHistoryRouter,
  observedSearchRouter,
  goldReadRouter,
  newsRouter,
  alertsRouter,
  realtimeRouter,
  wsTicketRouter,
  accessLog,
  realtimeMetrics,
}: HealthOptions): Express {
  const app = express();
  app.disable("x-powered-by");

  const observability = createObservability({
    accessLog,
    capabilitySnapshot,
    realtimeMetrics,
  });
  app.use(observability.middleware);
  app.use(observability.metricsRouter);

  app.use(createHealthRouter({
    checks,
    timeoutMs,
    maxInFlightProbes,
    applicationReady,
    capabilitySnapshot,
    fixtureReady,
    mongoCapabilityReady,
    ingestionCapabilityReady,
  }));

  const mongoPreGate: RequestHandler | undefined = beforeMongoRoute
    ? async (_request, _response, next) => {
      try {
        await beforeMongoRoute();
      } catch {
        // downstream route/handler will fail closed
      }
      next();
    }
    : undefined;

  if (authRouter) {
    if (mongoPreGate) app.use("/api/auth", mongoPreGate, authRouter);
    else app.use("/api/auth", authRouter);
  }
  if (stockSearchRouter) app.use("/api/assets", stockSearchRouter);
  if (dailyHistoryRouter) app.use("/api/assets", dailyHistoryRouter);
  if (observedSearchRouter) app.use("/api/observed/assets", observedSearchRouter);
  if (observedHistoryRouter) app.use("/api/observed/assets", observedHistoryRouter);
  app.use("/api/gold/quotes", (_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  if (goldReadRouter) app.use("/api/gold/quotes", goldReadRouter);
  if (newsRouter) app.use("/api/news", newsRouter);
  if (alertsRouter) {
    if (mongoPreGate) app.use("/api/alerts", mongoPreGate, alertsRouter);
    else app.use("/api/alerts", alertsRouter);
  }
  if (realtimeRouter) {
    if (mongoPreGate) app.use("/api/realtime", mongoPreGate, realtimeRouter);
    else app.use("/api/realtime", realtimeRouter);
  }
  if (wsTicketRouter) {
    if (mongoPreGate) app.use("/api/realtime", mongoPreGate, wsTicketRouter);
    else app.use("/api/realtime", wsTicketRouter);
  }
  if (watchlistRouter) {
    if (mongoPreGate) app.use("/api/watchlists", mongoPreGate, watchlistRouter);
    else app.use("/api/watchlists", watchlistRouter);
  }
  if (ingestionRouter) app.use("/internal/ingestion", ingestionRouter);
  app.use("/api", (_request, response) => response.status(404).json({ error: "not_found" }));
  app.use(createApiErrorHandler(onMongoDependencyError));

  return app;
}

export function createApiErrorHandler(onMongoDependencyError?: () => void): ErrorRequestHandler {
  return (error: unknown, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    response.set("Cache-Control", "no-store");
    const type = typeof error === "object" && error !== null && "type" in error ? error.type : undefined;
    if (type === "entity.too.large") {
      response.status(413).json({ error: "payload_too_large" });
      return;
    }
    if (type === "entity.parse.failed") {
      response.status(400).json({ error: "invalid_json" });
      return;
    }
    if (type === "charset.unsupported" || type === "encoding.unsupported") {
      response.status(415).json({ error: "unsupported_media_type" });
      return;
    }
    if (isMongoDependencyError(error)) {
      onMongoDependencyError?.();
      response.status(503).json({ error: "not_ready" });
      return;
    }
    response.status(500).json({ error: "internal_error" });
  };
}
