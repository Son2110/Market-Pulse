import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import type { Document } from "mongodb";
import { goldAsset } from "../src/gold-contract.js";
import { parseGoldHistoryQuery, parseGoldLatestQuery } from "../src/gold-read-contract.js";
import { GoldReadService } from "../src/gold-read.js";
import { collectedOrder, digest } from "../src/ingestion-contract.js";
import type { GoldReadRepository } from "../src/modules/gold/gold-repository.js";
import type { IdentifiedDocument, ObservedMarketRepository } from "../src/modules/market/observed-repository.js";
import { ObservedHistoryService } from "../src/observed-history.js";
import { ObservedSearchService } from "../src/observed-search.js";
import { handleReadyRead, setNoStore } from "../src/platform/http/no-store-handler.js";
import { goldOne } from "./gold-test-data.js";
import { observed } from "./observed-test-data.js";

function createInMemoryObservedRepo(seed?: {
  assets?: IdentifiedDocument[];
  candles?: Document[];
  deliveries?: IdentifiedDocument[];
}): ObservedMarketRepository {
  const assets = seed?.assets ?? [];
  const candles = seed?.candles ?? [];
  const deliveries = seed?.deliveries ?? [];
  return {
    async findAssetsByIds(assetIds) {
      const set = new Set(assetIds);
      return assets.filter(item => set.has(item._id));
    },
    async findAssetById(assetId) {
      return assets.find(item => item._id === assetId) ?? null;
    },
    async findLatestCandle(filter) {
      return candles
        .filter(c => c.record?.assetId === filter.assetId && c.record?.adjustmentBasis === filter.adjustmentBasis)
        .sort((a, b) => String(b.record?.tradingDate ?? "").localeCompare(String(a.record?.tradingDate ?? "")))[0] ?? null;
    },
    async findCandlesInRange(filter) {
      return candles
        .filter(c =>
          c.record?.assetId === filter.assetId
          && c.record?.adjustmentBasis === filter.adjustmentBasis
          && String(c.record?.tradingDate ?? "") >= filter.from
          && String(c.record?.tradingDate ?? "") <= filter.to)
        .sort((a, b) => String(a.record?.tradingDate ?? "").localeCompare(String(b.record?.tradingDate ?? "")));
    },
    async findLatestBatchCandles(assetIds) {
      const set = new Set(assetIds);
      const out: Document[] = [];
      for (const id of set) {
        const rows = candles
          .filter(c => c.record?.assetId === id)
          .sort((a, b) => String(b.record?.tradingDate ?? "").localeCompare(String(a.record?.tradingDate ?? "")))
          .slice(0, 2);
        out.push(...rows);
      }
      return out;
    },
    async findDeliveriesByIds(deliveryIds) {
      const set = new Set(deliveryIds);
      return deliveries.filter(item => set.has(item._id));
    },
  };
}

function createInMemoryGoldRepo(seed?: {
  assets?: IdentifiedDocument[];
  quotes?: Document[];
}): GoldReadRepository {
  const assets = seed?.assets ?? [];
  const quotes = seed?.quotes ?? [];
  return {
    async findAssetById(assetId) {
      return assets.find(item => item._id === assetId) ?? null;
    },
    async findAssetsByIds(assetIds, limit) {
      const set = new Set(assetIds);
      return assets.filter(item => set.has(item._id)).slice(0, limit);
    },
    async queryHistoryPage(query) {
      const matched = quotes.filter(q =>
        q.assetId === query.assetId
        && String(q.record?.time?.referenceDate ?? "") >= query.from
        && String(q.record?.time?.referenceDate ?? "") <= query.to);
      return { rows: matched.slice(query.offset, query.offset + query.limit), total: matched.length };
    },
    async queryLatestPage(query) {
      const matched = quotes.filter(q =>
        (query.provider === undefined || q.record?.provider === query.provider)
        && (query.product === undefined || q.record?.product === query.product)
        && (query.region === undefined || q.record?.region === query.region));
      return { rows: matched.slice(query.offset, query.offset + query.limit), total: matched.length };
    },
  };
}

test("ObservedSearchService and ObservedHistoryService work cleanly with an in-memory repository port", async () => {
  const payload = observed();
  const asset = payload.assets[0]!;
  const candle = payload.candles[0]!;
  const repo = createInMemoryObservedRepo({
    assets: [{ _id: asset.assetId, record: asset, rowDigest: digest(asset), dataset: payload.dataset, schemaVersion: payload.schemaVersion, firstDeliveryId: "d1" }],
    candles: [{
      _id: candle.barId,
      record: candle,
      dataset: payload.dataset,
      schemaVersion: payload.schemaVersion,
      barId: candle.barId,
      contentDigest: candle.contentDigest,
      collectedAt: candle.collectedAt,
      collectedOrder: collectedOrder(candle.collectedAt),
      deliveryId: "d1",
    }],
    deliveries: [{ _id: "d1", schemaVersion: "2.0.0", provider: "KBS", dataset: payload.dataset, status: "success" }],
  });

  const searchService = new ObservedSearchService(repo);
  const searchRes = await searchService.search("FPT");
  assert.equal(searchRes.data.length, 1);
  assert.equal(searchRes.data[0]!.hasData, true);
  assert.equal(searchRes.data[0]!.asset.symbol, "FPT");

  const historyService = new ObservedHistoryService(repo);
  const latest = await historyService.latestWindow("FPT");
  assert.equal(latest?.meta.status, "available");
  assert.equal(latest?.meta.latestTradingDate, candle.tradingDate);

  const batch = await historyService.latestBatch(["FPT", "VCB"]);
  assert.equal(batch.data.items.length, 2);
  assert.equal(batch.data.items[0]!.symbol, "FPT");
  assert.equal(batch.data.items[0]!.candle?.close, candle.close);
  assert.equal(batch.data.items[1]!.symbol, "VCB");
  assert.equal(batch.data.items[1]!.candle, null);

  const status = await historyService.collectionStatus("FPT", { from: candle.tradingDate, to: candle.tradingDate });
  assert.equal(status?.meta.selectedCandleCount, 1);
  assert.equal(status?.meta.candleCountsByDeliveryStatus.success, 1);
});

test("GoldReadService works cleanly with an in-memory repository port", async () => {
  const payload = goldOne(0);
  const row = payload.observations[0]!;
  const definition = goldAsset(row);
  const repo = createInMemoryGoldRepo({
    assets: [{ _id: row.assetId, record: definition, rowDigest: digest(definition), dataset: payload.dataset, schemaVersion: payload.schemaVersion, firstDeliveryId: "g1" }],
    quotes: [{
      _id: row.assetId,
      assetId: row.assetId,
      snapshotId: row.snapshotId,
      contentDigest: row.contentDigest,
      sourceVerified: row.time.sourceAsOf !== null,
      sourceOrder: row.time.sourceAsOf ?? "",
      collectedOrder: row.time.collectedAt,
      record: row,
      dataset: payload.dataset,
      schemaVersion: payload.schemaVersion,
      deliveryId: "g1",
    }],
  });

  const service = new GoldReadService(repo);
  const latestRes = await service.latest(parseGoldLatestQuery("/")!);
  assert.equal(latestRes.data.length, 1);
  assert.equal(latestRes.data[0]!.assetId, row.assetId);

  const historyRepo = createInMemoryGoldRepo({
    assets: [{ _id: row.assetId, record: definition, rowDigest: digest(definition), dataset: payload.dataset, schemaVersion: payload.schemaVersion, firstDeliveryId: "g1" }],
    quotes: [{
      _id: row.snapshotId,
      assetId: row.assetId,
      snapshotId: row.snapshotId,
      contentDigest: row.contentDigest,
      sourceVerified: row.time.sourceAsOf !== null,
      sourceOrder: row.time.sourceAsOf ?? "",
      collectedOrder: row.time.collectedAt,
      record: row,
      dataset: payload.dataset,
      schemaVersion: payload.schemaVersion,
      deliveryId: "g1",
    }],
  });
  const historyService = new GoldReadService(historyRepo);
  const date = row.time.referenceDate;
  const regionParam = row.region ? `&region=${encodeURIComponent(row.region)}` : "";
  const historyQuery = parseGoldHistoryQuery(`/?provider=${row.provider}&product=${row.product}${regionParam}&from=${date}&to=${date}`)!;
  const historyRes = await historyService.history(historyQuery);
  assert.equal(historyRes?.data.length, 1);

  const missingQuery = parseGoldHistoryQuery(`/?provider=${row.provider}&product=plain_ring_9999&from=${date}&to=${date}`)!;
  assert.equal(await historyService.history(missingQuery), null);
});

test("handleReadyRead and setNoStore enforce no-store, 404, 200, and sanitized 503 responses", async () => {
  const app = express();
  app.use(setNoStore);
  app.get("/ok", async (_req, res) => {
    await handleReadyRead(res, { isReady: () => true, read: async () => ({ ok: true }), unavailableError: "down" });
  });
  app.get("/missing", async (_req, res) => {
    await handleReadyRead(res, { isReady: () => true, read: async () => null, notFoundError: "not_found", unavailableError: "down" });
  });
  app.get("/not-ready", async (_req, res) => {
    await handleReadyRead(res, { isReady: () => false, read: async () => ({ ok: true }), unavailableError: "down" });
  });
  app.get("/boom", async (_req, res) => {
    await handleReadyRead(res, { isReady: () => true, read: async () => { throw new Error("secret db error"); }, unavailableError: "down" });
  });

  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  try {
    const base = `http://127.0.0.1:${port}`;
    const ok = await fetch(`${base}/ok`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.deepEqual(await ok.json(), { ok: true });

    const missing = await fetch(`${base}/missing`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "not_found" });

    const notReady = await fetch(`${base}/not-ready`);
    assert.equal(notReady.status, 503);
    assert.deepEqual(await notReady.json(), { error: "down" });

    const boom = await fetch(`${base}/boom`);
    assert.equal(boom.status, 503);
    const boomBody = await boom.text();
    assert.equal(boomBody.includes("secret db error"), false);
  } finally {
    server.close();
    await once(server, "close");
  }
});
