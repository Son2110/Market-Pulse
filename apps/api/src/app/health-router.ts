import { Router } from "express";
import { createBoundedProbe } from "../platform/health/dependency-probes.js";
import type { capabilitySnapshot as capabilitySnapshotFn } from "../platform/health/capability-state.js";

export interface HealthChecks {
  mongo: () => Promise<boolean>;
  redis: () => Promise<boolean>;
}

export interface HealthRouterOptions {
  checks: HealthChecks;
  timeoutMs?: number;
  maxInFlightProbes?: number;
  applicationReady?: () => boolean;
  capabilitySnapshot?: () => Promise<ReturnType<typeof capabilitySnapshotFn>>;
  fixtureReady?: () => boolean;
  mongoCapabilityReady?: () => boolean;
  ingestionCapabilityReady?: () => boolean;
}

function safeFlag(predicate: (() => boolean) | undefined, fallback: boolean): boolean {
  if (!predicate) return fallback;
  try {
    return Boolean(predicate());
  } catch {
    return false;
  }
}

/** Creates the Express router exposing liveness, full/capability readiness, and capability snapshots. */
export function createHealthRouter({
  checks,
  timeoutMs = 1000,
  maxInFlightProbes = 4,
  applicationReady = () => true,
  capabilitySnapshot,
  fixtureReady,
  mongoCapabilityReady,
  ingestionCapabilityReady,
}: HealthRouterOptions): Router {
  const router = Router();
  const mongoProbe = createBoundedProbe(() => checks.mongo(), {
    timeoutMs,
    maxInFlight: maxInFlightProbes,
  });
  const redisProbe = createBoundedProbe(() => checks.redis(), {
    timeoutMs,
    maxInFlight: maxInFlightProbes,
  });

  router.get("/health/live", (_request, response) => {
    response.set("Cache-Control", "no-store");
    response.status(200).json({ status: "alive" });
  });

  router.get("/health/ready", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    if (!safeFlag(applicationReady, true)) {
      response.status(503).json({ status: "not_ready" });
      return;
    }
    const [mongoReady, redisReady] = await Promise.all([
      mongoProbe.probe(),
      redisProbe.probe(),
    ]);
    const ready = mongoReady && redisReady && safeFlag(applicationReady, true);
    response.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready" });
  });

  router.get(["/health/read-ready", "/health/ready/fixture"], (_request, response) => {
    response.set("Cache-Control", "no-store");
    const ready = fixtureReady
      ? safeFlag(fixtureReady, false)
      : safeFlag(applicationReady, true);
    response.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready" });
  });

  router.get("/health/capabilities", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    if (!capabilitySnapshot) {
      response.status(503).json({ status: "unavailable" });
      return;
    }
    response.status(200).json(await capabilitySnapshot());
  });

  router.get("/health/ready/mongo", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    const capabilityReady = mongoCapabilityReady
      ? safeFlag(mongoCapabilityReady, false)
      : safeFlag(applicationReady, true);
    if (!capabilityReady) {
      response.status(503).json({ status: "not_ready" });
      return;
    }
    const mongoReady = await mongoProbe.probe();
    response.status(mongoReady ? 200 : 503).json({ status: mongoReady ? "ready" : "not_ready" });
  });

  router.get("/health/ready/ingestion", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    if (!safeFlag(ingestionCapabilityReady, false)) {
      response.status(503).json({ status: "not_ready" });
      return;
    }
    const mongoReady = await mongoProbe.probe();
    response.status(mongoReady ? 200 : 503).json({ status: mongoReady ? "ready" : "not_ready" });
  });

  return router;
}
