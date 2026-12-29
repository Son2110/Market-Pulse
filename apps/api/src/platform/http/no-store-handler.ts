import type { RequestHandler, Response } from "express";

export const setNoStore: RequestHandler = (_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
};

export interface ReadyReadOptions<T> {
  isReady: () => boolean;
  read: () => Promise<T | null | undefined>;
  unavailableError: string;
  notFoundError?: string;
}

/** Shared adapter helper applying no-store caching, readiness checks, optional 404 mapping, and sanitized 503 errors. */
export async function handleReadyRead<T>(response: Response, options: ReadyReadOptions<T>): Promise<void> {
  response.set("Cache-Control", "no-store");
  try {
    if (!options.isReady()) throw new Error("not_ready");
    const result = await options.read();
    if ((result === null || result === undefined) && options.notFoundError) {
      response.status(404).json({ error: options.notFoundError });
      return;
    }
    response.status(200).json(result);
  } catch {
    response.status(503).json({ error: options.unavailableError });
  }
}
