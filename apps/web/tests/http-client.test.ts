import assert from "node:assert/strict";
import test from "node:test";
import { fetchJson } from "../src/lib/http-client.js";

class TestApiError extends Error {
  constructor(public readonly kind: "invalid" | "missing" | "unavailable" | "timeout" | "response" | "network") {
    super(kind);
  }
}

function baseOptions(signal: AbortSignal, request: typeof fetch, overrides: Partial<Parameters<typeof fetchJson<{ ok: true }, TestApiError>>[0]> = {}) {
  return {
    url: "/api/test",
    signal,
    request,
    timeoutMs: 200,
    mapStatusError: (status: number) => new TestApiError(status === 400 ? "invalid" : status === 404 ? "missing" : "unavailable"),
    parseError: () => new TestApiError("response"),
    timeoutError: () => new TestApiError("timeout"),
    networkError: () => new TestApiError("network"),
    isDomainError: (error: unknown): error is TestApiError => error instanceof TestApiError,
    guard: (body: unknown) => typeof body === "object" && body !== null && (body as { ok?: unknown }).ok === true,
    ...overrides,
  };
}

test("fetchJson sends no-store and Accept headers and returns validated body", async () => {
  const controller = new AbortController();
  let capturedInit: RequestInit | undefined;
  const data = await fetchJson<{ ok: true }, TestApiError>(
    baseOptions(controller.signal, async (_url, init) => {
      capturedInit = init;
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  assert.deepEqual(data, { ok: true });
  assert.equal(capturedInit?.cache, "no-store");
  assert.deepEqual(capturedInit?.headers, { Accept: "application/json" });
});

test("fetchJson maps HTTP status codes, malformed JSON, and guard failures cleanly", async () => {
  const signal = new AbortController().signal;
  await assert.rejects(
    fetchJson(baseOptions(signal, async () => new Response("{}", { status: 400 }))),
    (err: unknown) => err instanceof TestApiError && err.kind === "invalid",
  );
  await assert.rejects(
    fetchJson(baseOptions(signal, async () => new Response("{}", { status: 404 }))),
    (err: unknown) => err instanceof TestApiError && err.kind === "missing",
  );
  await assert.rejects(
    fetchJson(baseOptions(signal, async () => new Response("{}", { status: 503 }))),
    (err: unknown) => err instanceof TestApiError && err.kind === "unavailable",
  );
  await assert.rejects(
    fetchJson(baseOptions(signal, async () => new Response("not-json", { status: 200 }))),
    (err: unknown) => err instanceof TestApiError && err.kind === "response",
  );
  await assert.rejects(
    fetchJson(baseOptions(signal, async () => new Response(JSON.stringify({ ok: false }), { status: 200 }))),
    (err: unknown) => err instanceof TestApiError && err.kind === "response",
  );
});

test("fetchJson maps timeout, rethrows caller abort, and maps network errors", async () => {
  const caller = new AbortController();
  await assert.rejects(
    fetchJson(baseOptions(caller.signal, async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }), { timeoutMs: 25 })),
    (err: unknown) => err instanceof TestApiError && err.kind === "timeout",
  );

  const abortedCaller = new AbortController();
  const abortReason = new DOMException("caller cancelled", "AbortError");
  abortedCaller.abort(abortReason);
  await assert.rejects(
    fetchJson(baseOptions(abortedCaller.signal, async () => { throw abortReason; })),
    (err: unknown) => err === abortReason,
  );

  let precheckCalled = false;
  await assert.rejects(
    fetchJson(baseOptions(abortedCaller.signal, async () => { precheckCalled = true; return new Response("{}"); }, { precheckAbort: true })),
    (err: unknown) => err === abortReason,
  );
  assert.equal(precheckCalled, false);

  await assert.rejects(
    fetchJson(baseOptions(new AbortController().signal, async () => { throw new TypeError("offline"); })),
    (err: unknown) => err instanceof TestApiError && err.kind === "network",
  );
});
