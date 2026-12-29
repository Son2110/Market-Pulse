import {
  REALTIME_FRESHNESS,
  REALTIME_MODE,
  REALTIME_PROVIDER,
  REALTIME_TICK_LABEL,
  REALTIME_TIMEZONE,
  type RealtimeTick,
  type TickFeedPort,
} from "./types.js";

const DEFAULT_BASELINES: Record<string, number> = {
  FPT: 102_500,
  VCB: 92_000,
  HPG: 26_500,
  VNM: 68_400,
  SSI: 27_800,
  MWG: 61_500,
  TCB: 24_200,
  VIC: 41_800,
  VHM: 42_500,
  MBB: 25_100,
  GAS: 73_200,
  ACB: 25_600,
  BID: 47_500,
  CTG: 36_800,
  STB: 34_200,
  SHS: 15_400,
  MSN: 71_000,
};

/** Deterministic mulberry32 PRNG so synthetic stream demos and tests are reproducible. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Synthetic tick generator implementing TickFeedPort.
 * Explicitly labeled synthetic/simulated so portfolio demos never claim live exchange data.
 */
export class SyntheticTickFeed implements TickFeedPort {
  public readonly mode = REALTIME_MODE;
  private readonly baselines: Map<string, number>;
  private readonly prices: Map<string, number>;
  private readonly symbols: readonly string[];
  private readonly rng: () => number;
  private sequence = 0;

  constructor(options: { symbols?: readonly string[]; baselines?: Record<string, number>; seed?: number } = {}) {
    const baseMap = options.baselines ?? DEFAULT_BASELINES;
    this.symbols = options.symbols ?? Object.keys(baseMap);
    this.baselines = new Map();
    this.prices = new Map();
    for (const symbol of this.symbols) {
      const baseline = Math.max(1_000, Math.round(baseMap[symbol] ?? 50_000));
      this.baselines.set(symbol, baseline);
      this.prices.set(symbol, baseline);
    }
    this.rng = mulberry32(options.seed ?? 20261229);
  }

  nextBatch(nowIso = new Date().toISOString()): RealtimeTick[] {
    const ticks: RealtimeTick[] = [];
    for (const symbol of this.symbols) {
      const baseline = this.baselines.get(symbol)!;
      const current = this.prices.get(symbol)!;
      // Bounded random walk (+/- 0.5% per tick), clamped to +/- 15% of baseline, rounded to 50 VND.
      const stepPct = (this.rng() - 0.5) * 0.01;
      const rawNext = current * (1 + stepPct);
      const minPrice = Math.max(100, Math.round((baseline * 0.85) / 50) * 50);
      const maxPrice = Math.round((baseline * 1.15) / 50) * 50;
      const stepped = Math.round(rawNext / 50) * 50;
      const nextPrice = Math.min(maxPrice, Math.max(minPrice, stepped));
      this.prices.set(symbol, nextPrice);
      const volume = Math.max(100, Math.floor(this.rng() * 5_000) * 10);
      this.sequence += 1;
      ticks.push({
        symbol,
        price: String(nextPrice),
        volume,
        ts: nowIso,
        mode: REALTIME_MODE,
        label: REALTIME_TICK_LABEL,
        provider: REALTIME_PROVIDER,
        currency: "VND",
        unit: "VND",
        timezone: REALTIME_TIMEZONE,
        freshness: REALTIME_FRESHNESS,
        sequence: this.sequence,
      });
    }
    return ticks;
  }
}
