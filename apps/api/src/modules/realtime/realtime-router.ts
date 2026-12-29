import { Router } from "express";
import { handleReadyRead, setNoStore } from "../../platform/http/no-store-handler.js";
import type { TimeSeriesTickRepository } from "./timeseries-store.js";
import {
  REALTIME_FRESHNESS,
  REALTIME_MODE,
  REALTIME_PROVIDER,
  REALTIME_TICK_LABEL,
  REALTIME_TIMEZONE,
} from "./types.js";

/** Read-only HTTP router exposing recent ticks from the MongoDB 8.0 Time Series collection. */
export function createRealtimeRouter(
  timeSeries: TimeSeriesTickRepository,
  isReady: () => boolean = () => true,
): Router {
  const router = Router();
  router.use(setNoStore);

  router.get("/ticks/:symbol", async (request, response) => {
    const rawSymbol = request.params.symbol;
    if (typeof rawSymbol !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(rawSymbol)) {
      response.status(400).json({ error: "invalid_symbol" });
      return;
    }
    const params = new URL(request.originalUrl, "http://localhost").searchParams;
    for (const key of params.keys()) {
      if ((key !== "limit" && key !== "windowMinutes") || params.getAll(key).length !== 1) {
        response.status(400).json({ error: "invalid_query" });
        return;
      }
    }
    const rawLimit = params.get("limit");
    const rawWindow = params.get("windowMinutes");
    if ((rawLimit !== null && !/^[1-9][0-9]{0,2}$/.test(rawLimit)) || (rawWindow !== null && !/^[1-9][0-9]{0,3}$/.test(rawWindow))) {
      response.status(400).json({ error: "invalid_query" });
      return;
    }
    const limit = rawLimit === null ? 60 : Number(rawLimit);
    const windowMinutes = rawWindow === null ? 60 : Number(rawWindow);
    if (limit < 1 || limit > 200 || windowMinutes < 1 || windowMinutes > 1440) {
      response.status(400).json({ error: "invalid_query" });
      return;
    }
    const symbol = rawSymbol.toUpperCase();
    await handleReadyRead(response, {
      isReady,
      read: async () => {
        const ticks = await timeSeries.readRecent(symbol, limit, windowMinutes);
        return {
          data: ticks,
          metadata: {
            symbol,
            count: ticks.length,
            mode: REALTIME_MODE,
            label: REALTIME_TICK_LABEL,
            provider: REALTIME_PROVIDER,
            freshness: REALTIME_FRESHNESS,
            currency: "VND" as const,
            unit: "VND" as const,
            timezone: REALTIME_TIMEZONE,
            windowMinutes,
          },
        };
      },
      unavailableError: "realtime_ticks_unavailable",
    });
  });

  return router;
}
