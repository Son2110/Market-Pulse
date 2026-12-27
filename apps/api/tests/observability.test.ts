import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/app/create-app.js";
import { resolveRequestId, type AccessLogEntry } from "../src/app/observability.js";

async function withServer(app: ReturnType<typeof createApp>, run: (baseUrl: string) => Promise<void>) {
  const server: Server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server did not bind a TCP port");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("resolveRequestId accepts safe IDs and replaces unsafe or missing ones", () => {
  assert.equal(resolveRequestId("req_abc-123.45"), "req_abc-123.45");
  assert.match(resolveRequestId(undefined), /^[0-9a-f-]{36}$/i);
  assert.match(resolveRequestId("bad id\nwith-injection"), /^[0-9a-f-]{36}$/i);
  assert.match(resolveRequestId("x".repeat(65)), /^[0-9a-f-]{36}$/i);
});

test("X-Request-Id is echoed and redacted structured access log excludes query strings and headers", async () => {
  const logs: AccessLogEntry[] = [];
  const app = createApp({
    checks: { mongo: async () => true, redis: async () => true },
    accessLog: (entry) => logs.push(entry),
  });

  await withServer(app, async (baseUrl) => {
    const res1 = await fetch(`${baseUrl}/health/live?token=secret-value`, {
      headers: { "x-request-id": "trace-001", authorization: "Bearer super-secret" },
    });
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("x-request-id"), "trace-001");

    const res2 = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res2.status, 404);
    assert.match(res2.headers.get("x-request-id") ?? "", /^[0-9a-f-]{36}$/i);
  });

  assert.equal(logs.length, 2);
  const first = logs[0]!;
  assert.equal(first.event, "http_request");
  assert.equal(first.requestId, "trace-001");
  assert.equal(first.method, "GET");
  assert.equal(first.path, "/health/live");
  assert.equal(first.status, 200);
  assert.equal(first.durationMs >= 0, true);
  assert.equal(JSON.stringify(logs).includes("secret-value"), false);
  assert.equal(JSON.stringify(logs).includes("super-secret"), false);
});

test("/metrics exposes Prometheus text counters, duration metrics, and capability gauges without caching", async () => {
  const app = createApp({
    checks: { mongo: async () => true, redis: async () => true },
    capabilitySnapshot: async () => ({
      status: "degraded",
      defaultMarketSource: "fixture",
      capabilities: {
        fixtureRead: "ready",
        account: "ready",
        watchlist: "ready",
        observedRead: "disabled",
        goldRead: "disabled",
        ingestionAcceptance: "unavailable",
        queueDispatch: "disabled",
        worker: "unknown",
      },
    }),
  });

  await withServer(app, async (baseUrl) => {
    await fetch(`${baseUrl}/health/live`);
    await fetch(`${baseUrl}/api/unknown-path`);

    const metricsRes = await fetch(`${baseUrl}/metrics`);
    assert.equal(metricsRes.status, 200);
    assert.equal(metricsRes.headers.get("cache-control"), "no-store");
    assert.match(metricsRes.headers.get("content-type") ?? "", /^text\/plain;/);
    const text = await metricsRes.text();

    assert.match(text, /# TYPE marketpulse_process_uptime_seconds gauge/);
    assert.match(text, /marketpulse_http_requests_total\{method="GET",route="\/health\/live",status="200"\} 1/);
    assert.match(text, /marketpulse_http_requests_total\{method="GET",route="\/unmatched",status="404"\} 1/);
    assert.match(text, /marketpulse_http_request_duration_ms_count\{method="GET",route="\/health\/live"\} 1/);
    assert.match(text, /marketpulse_dependency_ready\{capability="fixtureRead"\} 1/);
    assert.match(text, /marketpulse_dependency_ready\{capability="ingestionAcceptance"\} 0/);
    assert.equal(text.includes('capability="goldRead"'), false);
    assert.equal(text.includes('capability="worker"'), false);
  });
});

test("/metrics stays available when capabilitySnapshot rejects", async () => {
  const app = createApp({
    checks: { mongo: async () => false, redis: async () => false },
    capabilitySnapshot: async () => {
      throw new Error("boom");
    },
  });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/metrics`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /marketpulse_process_uptime_seconds/);
    assert.equal(text.includes("boom"), false);
  });
});
