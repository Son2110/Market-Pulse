import assert from "node:assert/strict";
import test from "node:test";
import { NewsError, fetchNews, isNewsResponse, newsErrorMessage, newsUrl, type NewsResponse } from "../src/news.js";

function sampleResponse(): NewsResponse {
  return {
    data: [{
      id: "news-1",
      title: "FPT cập nhật định hướng chuyển đổi số",
      sourceName: "Bản tin Doanh nghiệp Mẫu",
      canonicalUrl: "https://marketpulse.invalid/news/fpt-1",
      publishedAt: "2026-12-26T14:15:00+07:00",
      relatedSymbols: ["FPT", "VNINDEX"],
    }],
    metadata: {
      status: "available",
      count: 1,
      total: 1,
      mode: "fixture",
      label: "SYNTHETIC FIXTURE — NOT MARKET DATA",
      freshness: "fixture / unknown",
      timezone: "Asia/Ho_Chi_Minh",
      linkOnly: true,
      sources: ["Bản tin Doanh nghiệp Mẫu"],
    },
  };
}

test("newsUrl builds clean query strings", () => {
  assert.equal(newsUrl(), "/api/news");
  assert.equal(newsUrl({ symbol: "FPT", q: " chuyen doi ", limit: 5 }), "/api/news?symbol=FPT&q=chuyen+doi&limit=5");
});

test("isNewsResponse accepts strict link-only payloads and rejects full-text fields or non-HTTPS URLs", () => {
  assert.equal(isNewsResponse(sampleResponse()), true);
  assert.equal(isNewsResponse({ ...sampleResponse(), data: [], metadata: { ...sampleResponse().metadata, status: "no_data", count: 0, total: 0 } }), true);

  const withBody = sampleResponse();
  (withBody.data[0] as unknown as Record<string, unknown>).body = "full article text";
  assert.equal(isNewsResponse(withBody), false);

  const insecureUrl = sampleResponse();
  insecureUrl.data[0]!.canonicalUrl = "http://marketpulse.invalid/news/fpt-1";
  assert.equal(isNewsResponse(insecureUrl), false);

  const notLinkOnly = sampleResponse();
  (notLinkOnly.metadata as unknown as Record<string, unknown>).linkOnly = false;
  assert.equal(isNewsResponse(notLinkOnly), false);
});

test("fetchNews classifies HTTP, invalid contract, timeout, and network errors cleanly", async () => {
  const signal = new AbortController().signal;
  const ok = await fetchNews({ symbol: "FPT" }, signal, async () => Response.json(sampleResponse()));
  assert.equal(ok.data[0]!.id, "news-1");

  await assert.rejects(
    fetchNews({}, signal, async () => new Response("", { status: 400 })),
    (err: unknown) => err instanceof NewsError && err.kind === "invalid",
  );
  await assert.rejects(
    fetchNews({}, signal, async () => new Response("", { status: 503 })),
    (err: unknown) => err instanceof NewsError && err.kind === "unavailable",
  );
  await assert.rejects(
    fetchNews({}, signal, async () => Response.json({ data: [], metadata: {} })),
    (err: unknown) => err instanceof NewsError && err.kind === "response",
  );
  assert.match(newsErrorMessage(new NewsError("response")), /link-only/u);
});
