declare const __MP_DEFAULT_MARKET_SOURCE_ENV__: string | undefined;

export type MarketSource = "fixture" | "observed";

/** Resolves a raw market-source setting strictly, defaulting to "fixture" when omitted. */
export function resolveDefaultMarketSource(raw: unknown): MarketSource {
  if (raw === undefined) return "fixture";
  if (raw === "fixture" || raw === "observed") return raw;
  throw new Error("Invalid DEFAULT_MARKET_SOURCE configuration.");
}

const runtimeOverride = (globalThis as { __MP_DEFAULT_MARKET_SOURCE__?: unknown }).__MP_DEFAULT_MARKET_SOURCE__;
const buildEnvSource = typeof __MP_DEFAULT_MARKET_SOURCE_ENV__ !== "undefined" ? __MP_DEFAULT_MARKET_SOURCE_ENV__ : undefined;

/** Effective default market source: runtime global (for static builds) overrides Vite build/dev env. */
export const DEFAULT_MARKET_SOURCE: MarketSource = resolveDefaultMarketSource(runtimeOverride ?? buildEnvSource);
