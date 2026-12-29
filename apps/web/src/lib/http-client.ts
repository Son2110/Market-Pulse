export interface FetchJsonOptions<E extends Error> {
  url: string;
  signal: AbortSignal;
  request?: typeof fetch;
  timeoutMs?: number;
  precheckAbort?: boolean;
  mapStatusError: (status: number) => E;
  parseError: () => E;
  timeoutError: () => E;
  networkError: () => E;
  isDomainError: (error: unknown) => error is E;
  guard: (body: unknown) => boolean;
}

/**
 * Template Method HTTP gateway encapsulating timeout control, AbortSignal composition,
 * no-store caching, JSON parsing, runtime contract validation, and safe error mapping.
 */
export async function fetchJson<T, E extends Error>({
  url,
  signal,
  request = fetch,
  timeoutMs = 10_000,
  precheckAbort = false,
  mapStatusError,
  parseError,
  timeoutError,
  networkError,
  isDomainError,
  guard,
}: FetchJsonOptions<E>): Promise<T> {
  if (precheckAbort) signal.throwIfAborted();
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await request(url, {
      signal: AbortSignal.any([signal, timeout.signal]),
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw mapStatusError(response.status);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw parseError();
    }
    if (precheckAbort) {
      signal.throwIfAborted();
      timeout.signal.throwIfAborted();
    }
    if (!guard(body)) throw parseError();
    return body as T;
  } catch (error) {
    if (signal.aborted) throw error;
    if (timeout.signal.aborted) throw timeoutError();
    if (isDomainError(error)) throw error;
    throw networkError();
  } finally {
    clearTimeout(timer);
  }
}
