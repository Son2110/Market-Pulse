/** Checks whether a value is a non-null, non-array plain record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks whether a value is a record with the exact expected own keys. */
export function hasExactKeys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  return isRecord(value)
    && Object.keys(value).length === expected.length
    && expected.every(key => Object.hasOwn(value, key));
}

/** Checks whether a value is a record matching the exact expected keys and strict field values. */
export function matchesExactFields(value: unknown, expected: Record<string, unknown>): boolean {
  return hasExactKeys(value, Object.keys(expected))
    && Object.entries(expected).every(([key, field]) => value[key] === field);
}

/** Validates a Gregorian YYYY-MM-DD calendar date (rejecting 0000- and trailing newlines). */
export function isValidCalendarDate(value: unknown): value is string {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}$(?![\s\S])/.test(value)
    && !value.startsWith("0000-")
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

/** Validates a positive canonical decimal string (no leading/trailing zeros or exponent, max 128 chars). */
export function isPositiveCanonicalDecimal(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= 128
    && /^(?:0|[1-9][0-9]*)(?:\.[0-9]*[1-9])?$(?![\s\S])/.test(value)
    && value !== "0";
}

/** Compares two positive canonical decimal strings without floating-point precision loss. */
export function compareCanonicalDecimal(a: string, b: string): number {
  const [ai = "", af = ""] = a.split(".");
  const [bi = "", bf = ""] = b.split(".");
  if (ai.length !== bi.length) return ai.length > bi.length ? 1 : -1;
  const maxFrac = Math.max(af.length, bf.length);
  const av = ai + af.padEnd(maxFrac, "0");
  const bv = bi + bf.padEnd(maxFrac, "0");
  return av === bv ? 0 : av > bv ? 1 : -1;
}

export interface ObservedCloseChange {
  direction: "up" | "down" | "flat";
  change: string;
  changePercent: string;
}

/** Formats an unsigned scaled BigInt integer as a canonical decimal string without trailing zeros. */
function formatScaledBigInt(absValue: bigint, scale: number): string {
  if (absValue === 0n) return "0";
  const digits = absValue.toString();
  if (scale === 0) return digits;
  const padded = digits.padStart(scale + 1, "0");
  const whole = padded.slice(0, -scale);
  const frac = padded.slice(-scale).replace(/0+$/u, "");
  return frac ? `${whole}.${frac}` : whole;
}

/**
 * Computes exact close-to-close change (BigInt) and half-up 2-decimal percentage from two positive
 * canonical decimal strings. Returns null if either input is invalid or zero.
 */
export function observedCloseChange(currentClose: string, previousClose: string): ObservedCloseChange | null {
  if (!isPositiveCanonicalDecimal(currentClose) || !isPositiveCanonicalDecimal(previousClose)) return null;
  const [ci = "0", cf = ""] = currentClose.split(".");
  const [pi = "0", pf = ""] = previousClose.split(".");
  const scale = Math.max(cf.length, pf.length);
  const current = BigInt(ci + cf.padEnd(scale, "0"));
  const previous = BigInt(pi + pf.padEnd(scale, "0"));
  const diff = current - previous;
  const direction: ObservedCloseChange["direction"] = diff > 0n ? "up" : diff < 0n ? "down" : "flat";
  const absDiff = diff < 0n ? -diff : diff;
  const sign = direction === "up" ? "+" : direction === "down" ? "-" : "";
  const change = `${sign}${formatScaledBigInt(absDiff, scale)}`;
  const scaledPct = absDiff * 10000n;
  const quotient = scaledPct / previous;
  const roundedPct = (scaledPct % previous) * 2n >= previous ? quotient + 1n : quotient;
  const pctDigits = roundedPct.toString().padStart(3, "0");
  const pctSign = roundedPct > 0n ? sign : "";
  const changePercent = `${pctSign}${pctDigits.slice(0, -2)}.${pctDigits.slice(-2)}`;
  return { direction, change, changePercent };
}

/** Validates a naive provider calendar/clock label (YYYY-MM-DD[T ]HH:MM[:SS[.ffffff]]). */
export function isValidProviderClock(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?$(?![\s\S])/.exec(value);
  return !!match
    && isValidCalendarDate(match[1])
    && Number(match[2]) <= 23
    && Number(match[3]) <= 59
    && Number(match[4] ?? 0) <= 59;
}

/** Validates a collectedAt ISO timestamp with explicit offset/Z and UTC year 0001..9999. */
export function isValidCollectedTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 32) return false;
  const match = /^(.*)(Z|[+-](\d{2}):(\d{2}))$(?![\s\S])/.exec(value);
  if (
    !match
    || !match[1]
    || match[2] === "-00:00"
    || !match[1].includes("T")
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(match[1])
    || !isValidProviderClock(match[1])
    || (match[2] !== "Z" && (Number(match[3]) > 23 || Number(match[4]) > 59))
    || !Number.isFinite(Date.parse(value))
  ) {
    return false;
  }
  const utcYear = new Date(value).getUTCFullYear();
  return utcYear >= 1 && utcYear <= 9999;
}

/** Validates a strict X.Y.Z semver string (no prefix, prerelease, or trailing newline, max 32 chars). */
export function isSemver(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= 32
    && /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$(?![\s\S])/.test(value);
}
