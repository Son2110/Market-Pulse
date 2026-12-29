export type MarketSource = "fixture" | "observed";

export interface ApiConfig {
  port: number;
  host: string;
  mongoUrl: string;
  redisUrl: string;
  connectAttempts: number;
  connectDelayMs: number;
  dependencyTimeoutMs: number;
  authRateLimitMax: number;
  authRateLimitWindowMs: number;
  authKdfConcurrency: number;
  ingestionSecret?: string;
  observedReadsEnabled: boolean;
  goldReadsEnabled: boolean;
  defaultMarketSource: MarketSource;
  realtimeStreamEnabled: boolean;
  realtimeTickIntervalMs: number;
}

function integerSetting(name: string, value: string | undefined, fallback: number, minimum: number, maximum: number): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`Invalid ${name} configuration.`);
  }
  return parsed;
}

function urlSetting(name: string, value: string | undefined, fallback: string, protocols: string[]): string {
  const candidate = value ?? fallback;
  try {
    const parsed = new URL(candidate);
    if (!protocols.includes(parsed.protocol)) throw new Error();
  } catch {
    throw new Error(`Invalid ${name} configuration.`);
  }
  return candidate;
}

function hostSetting(value: string | undefined): string {
  const candidate = value ?? "127.0.0.1";
  if (!/^[a-zA-Z0-9.:-]+$/.test(candidate)) throw new Error("Invalid HOST configuration.");
  return candidate;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  if (env.GOLD_READS_ENABLED !== undefined && !["true", "false"].includes(env.GOLD_READS_ENABLED)) throw new Error("Invalid GOLD_READS_ENABLED configuration.");
  if (env.OBSERVED_READS_ENABLED !== undefined && !["true", "false"].includes(env.OBSERVED_READS_ENABLED)) throw new Error("Invalid OBSERVED_READS_ENABLED configuration.");
  if (env.REALTIME_STREAM_ENABLED !== undefined && !["true", "false"].includes(env.REALTIME_STREAM_ENABLED)) throw new Error("Invalid REALTIME_STREAM_ENABLED configuration.");
  if (env.DEFAULT_MARKET_SOURCE !== undefined && !["fixture", "observed"].includes(env.DEFAULT_MARKET_SOURCE)) throw new Error("Invalid DEFAULT_MARKET_SOURCE configuration.");
  if (env.INGESTION_SECRET && !/^[a-fA-F0-9]{64}$/.test(env.INGESTION_SECRET)) throw new Error("Invalid INGESTION_SECRET configuration.");
  const observedReadsEnabled = env.OBSERVED_READS_ENABLED === "true";
  const defaultMarketSource = (env.DEFAULT_MARKET_SOURCE as MarketSource | undefined) ?? "fixture";
  if (defaultMarketSource === "observed" && !observedReadsEnabled) {
    throw new Error("DEFAULT_MARKET_SOURCE=observed requires OBSERVED_READS_ENABLED=true.");
  }
  return {
    port: integerSetting("PORT", env.PORT, 3001, 1, 65535),
    host: hostSetting(env.HOST),
    mongoUrl: urlSetting("MONGODB_URL", env.MONGODB_URL, "mongodb://127.0.0.1:27017/marketpulse", ["mongodb:", "mongodb+srv:"]),
    redisUrl: urlSetting("REDIS_URL", env.REDIS_URL, "redis://127.0.0.1:6379", ["redis:", "rediss:"]),
    connectAttempts: integerSetting("CONNECT_ATTEMPTS", env.CONNECT_ATTEMPTS, 5, 1, 10),
    connectDelayMs: integerSetting("CONNECT_DELAY_MS", env.CONNECT_DELAY_MS, 500, 0, 5000),
    dependencyTimeoutMs: integerSetting("DEPENDENCY_TIMEOUT_MS", env.DEPENDENCY_TIMEOUT_MS, 1000, 100, 10000),
    authRateLimitMax: integerSetting("AUTH_RATE_LIMIT_MAX", env.AUTH_RATE_LIMIT_MAX, 20, 1, 1000),
    authRateLimitWindowMs: integerSetting("AUTH_RATE_LIMIT_WINDOW_MS", env.AUTH_RATE_LIMIT_WINDOW_MS, 60_000, 1000, 3_600_000),
    authKdfConcurrency: integerSetting("AUTH_KDF_CONCURRENCY", env.AUTH_KDF_CONCURRENCY, 2, 1, 2),
    ingestionSecret: env.INGESTION_SECRET || undefined,
    observedReadsEnabled,
    goldReadsEnabled: env.GOLD_READS_ENABLED === "true",
    defaultMarketSource,
    realtimeStreamEnabled: env.REALTIME_STREAM_ENABLED === "true",
    realtimeTickIntervalMs: integerSetting("REALTIME_TICK_INTERVAL_MS", env.REALTIME_TICK_INTERVAL_MS, 1000, 100, 60_000),
  };
}
