import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../src/config.js";

test("gold reads are strictly opt-in and independent of ingestion", () => {
  assert.equal(readConfig({}).goldReadsEnabled, false);
  assert.equal(readConfig({ GOLD_READS_ENABLED: "false" }).goldReadsEnabled, false);
  const config = readConfig({ GOLD_READS_ENABLED: "true" });
  assert.equal(config.goldReadsEnabled, true);
  assert.equal(config.ingestionSecret, undefined);
  for (const value of ["", "1", "TRUE", "true ", "yes"]) assert.throws(() => readConfig({ GOLD_READS_ENABLED: value }), /Invalid GOLD_READS_ENABLED configuration/);
});

test("internal ingestion secret is optional and requires 32 random bytes encoded as hex", () => {
  assert.equal(readConfig({}).ingestionSecret, undefined);
  assert.equal(readConfig({ INGESTION_SECRET: "" }).ingestionSecret, undefined);
  assert.equal(readConfig({ INGESTION_SECRET: "a".repeat(64) }).ingestionSecret, "a".repeat(64));
  for (const value of ["short", "g".repeat(64), "a".repeat(63), " a".repeat(32)]) assert.throws(() => readConfig({ INGESTION_SECRET: value }), /INGESTION_SECRET/);
});

test("API defaults use local MongoDB and Redis with bounded retries", () => {
  const config = readConfig({});
  assert.equal(config.port, 3001);
  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.mongoUrl, "mongodb://127.0.0.1:27017/marketpulse");
  assert.equal(config.redisUrl, "redis://127.0.0.1:6379");
  assert.equal(config.connectAttempts, 5);
  assert.equal(config.dependencyTimeoutMs, 1000);
});

test("default market source defaults to fixture and fails closed when observed reads are disabled", () => {
  assert.equal(readConfig({}).defaultMarketSource, "fixture");
  assert.equal(readConfig({ DEFAULT_MARKET_SOURCE: "fixture" }).defaultMarketSource, "fixture");
  const observed = readConfig({ DEFAULT_MARKET_SOURCE: "observed", OBSERVED_READS_ENABLED: "true" });
  assert.equal(observed.defaultMarketSource, "observed");
  assert.equal(observed.observedReadsEnabled, true);
  assert.throws(() => readConfig({ DEFAULT_MARKET_SOURCE: "observed" }), /DEFAULT_MARKET_SOURCE=observed requires OBSERVED_READS_ENABLED=true/);
  assert.throws(() => readConfig({ DEFAULT_MARKET_SOURCE: "observed", OBSERVED_READS_ENABLED: "false" }), /DEFAULT_MARKET_SOURCE=observed requires OBSERVED_READS_ENABLED=true/);
  for (const value of ["", "FIXTURE", "observed ", "live"]) {
    assert.throws(() => readConfig({ DEFAULT_MARKET_SOURCE: value }), /Invalid DEFAULT_MARKET_SOURCE configuration/);
  }
});

test("invalid ports and dependency URLs are rejected without echoing values", () => {
  assert.throws(() => readConfig({ PORT: "99999" }), /Invalid PORT configuration/);
  assert.throws(() => readConfig({ MONGODB_URL: "not-a-url" }), /Invalid MONGODB_URL configuration/);
  assert.throws(() => readConfig({ REDIS_URL: "https://private-token.invalid" }), /Invalid REDIS_URL configuration/);
  assert.throws(() => readConfig({ HOST: "0.0.0.0;bad" }), /Invalid HOST configuration/);
});
