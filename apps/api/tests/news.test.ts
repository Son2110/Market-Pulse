import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createApp } from "../src/app/create-app.js";
import { NewsService, SYNTHETIC_NEWS_CATALOG, createNewsRouter, parseNewsQuery, type NewsItem } from "../src/modules/news/index.js";

test("parseNewsQuery validates allowed params and rejects malformed, duplicate, or unregistered inputs", () => {
  assert.deepEqual(parseNewsQuery("/api/news"), { limit: 20 });
  assert.deepEqual(
    parseNewsQuery("/api/news?symbol=fpt&source=MarketPulse%20Fixture%20Wire&q=chuyen%20doi&limit=5"),
    { symbol: "FPT", source: "MarketPulse Fixture Wire", q: "chuyen doi", limit: 5 },
  );
  for (const bad of [
    "/api/news?unknown=1",
    "/api/news?symbol=",
    "/api/news?symbol=UNKNOWN",
    "/api/news?symbol=FPT&symbol=VCB",
    "/api/news?limit=0",
    "/api/news?limit=51",
    "/api/news?limit=abc",
    "/api/news?q=%20",
    `/api/news?q=${"a".repeat(101)}`,
  ]) {
    assert.equal(parseNewsQuery(bad), null, `expected null for ${bad}`);
  }
});

test("NewsService returns newest-first link-only metadata, filters diacritic-insensitively, and forbids full-text fields", () => {
  const service = new NewsService(SYNTHETIC_NEWS_CATALOG);
  const all = service.list({ limit: 20 });
  assert.equal(all.metadata.linkOnly, true);
  assert.equal(all.metadata.mode, "fixture");
  assert.equal(all.metadata.label, "SYNTHETIC FIXTURE — NOT MARKET DATA");
  assert.equal(all.data.length, SYNTHETIC_NEWS_CATALOG.length);
  assert(Date.parse(all.data[0]!.publishedAt) >= Date.parse(all.data[1]!.publishedAt));
  for (const item of all.data) {
    assert.deepEqual(Object.keys(item).sort(), ["canonicalUrl", "id", "publishedAt", "relatedSymbols", "sourceName", "title"]);
  }

  const fpt = service.list({ symbol: "FPT", limit: 20 });
  assert(fpt.data.length >= 2);
  assert(fpt.data.every(item => item.relatedSymbols.includes("FPT")));

  const searched = service.list({ q: "chuyen doi so", limit: 20 });
  assert.equal(searched.data.length, 1);
  assert.equal(searched.data[0]!.id, "news-20261226-02");

  const empty = service.list({ q: "khong-ton-tai-xyz", limit: 20 });
  assert.equal(empty.metadata.status, "no_data");
  assert.equal(empty.data.length, 0);

  assert.throws(
    () => new NewsService([{ ...SYNTHETIC_NEWS_CATALOG[0]!, body: "forbidden" } as unknown as NewsItem]),
    /forbidden_news_full_text_field/,
  );
  assert.throws(
    () => new NewsService([{ ...SYNTHETIC_NEWS_CATALOG[0]!, canonicalUrl: "http://insecure.invalid/news" }]),
    /invalid_news_url/,
  );
});

test("GET /api/news responds with no-store header and 400 on invalid query", async t => {
  const app = createApp({
    checks: { mongo: async () => true, redis: async () => true },
    newsRouter: createNewsRouter(new NewsService()),
  });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;

  const ok = await fetch(`${base}/api/news?symbol=VCB&limit=2`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  const body = await ok.json() as { data: NewsItem[]; metadata: { count: number; total: number; linkOnly: boolean } };
  assert.equal(body.data.length, 2);
  assert.equal(body.metadata.count, 2);
  assert(body.metadata.total >= 2);
  assert.equal(body.metadata.linkOnly, true);

  const bad = await fetch(`${base}/api/news?symbol=INVALID`);
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get("cache-control"), "no-store");
  assert.deepEqual(await bad.json(), { error: "invalid_query" });
});
