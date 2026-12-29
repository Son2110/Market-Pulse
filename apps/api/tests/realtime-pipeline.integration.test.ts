import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MongoClient, ObjectId } from "mongodb";
import { createClient } from "redis";
import { readConfig } from "../src/config.js";
import {
  AlertEngine,
  MongoAlertRepository,
  MongoTimeSeriesTickRepository,
  RealtimeStreamPipeline,
  RedisAlertRateLimiter,
  SyntheticTickFeed,
  TIME_SERIES_COLLECTION,
} from "../src/modules/realtime/index.js";

test("real MongoDB 8.0 Time Series + Redis Streams/PubSub pipeline persists ticks and triggers rate-limited alerts", async (t) => {
  const config = readConfig();
  const mongo = new MongoClient(config.mongoUrl, { serverSelectionTimeoutMS: 1500 });
  const redis = createClient({ url: config.redisUrl, socket: { connectTimeout: 1500 } });
  const subscriber = createClient({ url: config.redisUrl, socket: { connectTimeout: 1500 } });
  redis.on("error", () => undefined);
  subscriber.on("error", () => undefined);
  const dbName = `marketpulse_rt_test_${randomUUID().replaceAll("-", "")}`;
  const suffix = randomUUID().slice(0, 8);
  const streamKey = `mp:test:ticks:${suffix}`;
  const groupName = `mp-test-group-${suffix}`;
  const ticksChannel = `mp:test:pub:ticks:${suffix}`;
  const alertsChannel = `mp:test:pub:alerts:${suffix}`;

  let mongoConnected = false;
  let redisConnected = false;
  let pipeline: RealtimeStreamPipeline | undefined;

  try {
    try {
      await mongo.connect();
      mongoConnected = true;
      await redis.connect();
      await subscriber.connect();
      redisConnected = true;
    } catch {
      t.skip("MongoDB or Redis unavailable in this environment");
      return;
    }

    const db = mongo.db(dbName);
    const timeSeries = new MongoTimeSeriesTickRepository(db);
    const alertRepo = new MongoAlertRepository(db);
    await Promise.all([timeSeries.initialize(), alertRepo.initialize()]);

    // Confirm native MongoDB 8.0 Time Series collection metadata.
    const info = await db.listCollections({ name: TIME_SERIES_COLLECTION }).toArray();
    assert.equal(info.length, 1);
    assert.equal((info[0] as { type?: string }).type, "timeseries");

    const userId = new ObjectId();
    await alertRepo.createRule({
      userId,
      symbol: "FPT",
      condition: "above",
      thresholdPrice: "100000",
      cooldownSeconds: 60,
      now: new Date(),
    });

    const receivedTicks: string[] = [];
    const receivedAlerts: string[] = [];
    await subscriber.subscribe(ticksChannel, (msg) => receivedTicks.push(msg));
    await subscriber.subscribe(alertsChannel, (msg) => receivedAlerts.push(msg));

    const rateLimiter = new RedisAlertRateLimiter(redis);
    pipeline = new RealtimeStreamPipeline({
      redisUrl: config.redisUrl,
      feed: new SyntheticTickFeed({ symbols: ["FPT"], baselines: { FPT: 102_500 }, seed: 7 }),
      timeSeries,
      alertEngine: new AlertEngine(alertRepo, rateLimiter),
      tickIntervalMs: 120,
      batchFlushMs: 150,
      streamKey,
      groupName,
      consumerName: `test-${suffix}`,
      ticksChannel,
      alertsChannel,
    });
    await pipeline.start();

    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline && (receivedTicks.length < 2 || receivedAlerts.length < 1)) {
      await new Promise((r) => setTimeout(r, 100));
    }

    await pipeline.stop();
    pipeline = undefined;

    assert.equal(receivedTicks.length >= 2, true, "expected ticks on Redis Pub/Sub");
    assert.equal(receivedAlerts.length, 1, "expected exactly 1 alert (cooldown prevents duplicates)");

    const storedTicks = await timeSeries.readRecent("FPT", 20, 10);
    assert.equal(storedTicks.length >= 2, true, "expected ticks persisted in MongoDB time-series collection");
    assert.equal(storedTicks[0]!.mode, "synthetic_stream");

    const storedEvents = await alertRepo.listEventsByUser(userId, 10);
    assert.equal(storedEvents.length, 1);
  } finally {
    await pipeline?.stop().catch(() => undefined);
    if (redisConnected) {
      await subscriber.unsubscribe().catch(() => undefined);
      await redis.del(streamKey).catch(() => undefined);
      await Promise.allSettled([
        subscriber.quit().catch(() => subscriber.destroy()),
        redis.quit().catch(() => redis.destroy()),
      ]);
    } else {
      if (subscriber.isOpen) subscriber.destroy();
      if (redis.isOpen) redis.destroy();
    }
    if (mongoConnected) {
      await mongo.db(dbName).dropDatabase().catch(() => undefined);
      await mongo.close().catch(() => undefined);
    }
  }
});
