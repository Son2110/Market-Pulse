import { useEffect, useRef, useState } from "react";
import {
  RealtimeError,
  fetchRealtimeTicks,
  isAlertEvent,
  isRealtimeTick,
  issueWsTicket,
  listAlertEvents,
  realtimeWsUrl,
  type AlertEvent,
  type RealtimeTick,
} from "../realtime.js";

export type WsConnectionStatus = "idle" | "connecting" | "connected" | "reconnecting" | "disabled";

const MAX_SERIES_POINTS = 40;
const MAX_ALERT_FEED = 20;

export function useRealtimeWatchlist(token: string | undefined, symbols: readonly string[]) {
  const [status, setStatus] = useState<WsConnectionStatus>("idle");
  const [ticksBySymbol, setTicksBySymbol] = useState<Record<string, RealtimeTick>>({});
  const [seriesBySymbol, setSeriesBySymbol] = useState<Record<string, RealtimeTick[]>>({});
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const disabled = status === "disabled";
  const symbolsKey = [...symbols].sort().join(",");
  const symbolsRef = useRef<readonly string[]>(symbols);
  symbolsRef.current = symbols;

  // Send updated subscription list whenever watchlist membership changes.
  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "subscribe", symbols: symbolsRef.current }));
    }
  }, [symbolsKey]);

  // Seed rolling sparkline history from MongoDB 8.0 Time Series endpoint and alert event history.
  useEffect(() => {
    if (!token || disabled) return;
    const controller = new AbortController();
    void listAlertEvents(token, controller.signal, MAX_ALERT_FEED).then((items) => {
      if (!controller.signal.aborted) setAlerts(items);
    }).catch(() => undefined);

    for (const sym of symbolsRef.current) {
      void fetchRealtimeTicks(sym, controller.signal, 30, 60).then((res) => {
        if (controller.signal.aborted || res.data.length === 0) return;
        setSeriesBySymbol((prev) => ({
          ...prev,
          [sym]: res.data.slice(-MAX_SERIES_POINTS),
        }));
        setTicksBySymbol((prev) => (prev[sym] ? prev : { ...prev, [sym]: res.data.at(-1)! }));
      }).catch(() => undefined);
    }
    return () => controller.abort();
  }, [token, symbolsKey, disabled]);

  // Establish WebSocket via single-use Redis GETDEL ticket with exponential backoff + jitter reconnect.
  useEffect(() => {
    if (!token) {
      setStatus("idle");
      return;
    }
    let cancelled = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const ticketAbort = new AbortController();

    const connect = async () => {
      if (cancelled) return;
      setStatus(attempt === 0 ? "connecting" : "reconnecting");
      let ticket: string;
      try {
        const issued = await issueWsTicket(token, ticketAbort.signal);
        if (cancelled) return;
        ticket = issued.ticket;
      } catch (error) {
        if (cancelled) return;
        if (error instanceof RealtimeError && error.kind === "disabled") {
          setStatus("disabled");
          return;
        }
        if (error instanceof RealtimeError && error.kind === "unauthorized") {
          setStatus("idle");
          return;
        }
        attempt += 1;
        const delayMs = Math.min(15_000, 1_000 * 2 ** Math.min(attempt, 4)) + Math.floor(Math.random() * 400);
        retryTimer = setTimeout(() => void connect(), delayMs);
        return;
      }

      const ws = new WebSocket(realtimeWsUrl(ticket));
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (cancelled) {
          ws.close();
          return;
        }
        attempt = 0;
        setStatus("connected");
        if (symbolsRef.current.length > 0) {
          ws.send(JSON.stringify({ type: "subscribe", symbols: symbolsRef.current }));
        }
      });

      ws.addEventListener("message", (event) => {
        if (cancelled || typeof event.data !== "string") return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;
        const msg = parsed as { type?: unknown; data?: unknown };
        if (msg.type === "tick" && isRealtimeTick(msg.data)) {
          const tick = msg.data;
          setTicksBySymbol((prev) => ({ ...prev, [tick.symbol]: tick }));
          setSeriesBySymbol((prev) => {
            const existing = prev[tick.symbol] ?? [];
            const next = [...existing, tick].slice(-MAX_SERIES_POINTS);
            return { ...prev, [tick.symbol]: next };
          });
        } else if (msg.type === "alert" && isAlertEvent(msg.data)) {
          const incoming = msg.data;
          setAlerts((prev) => (prev.some((a) => a.id === incoming.id) ? prev : [incoming, ...prev].slice(0, MAX_ALERT_FEED)));
        }
      });

      ws.addEventListener("close", () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (cancelled) return;
        attempt += 1;
        const delayMs = Math.min(15_000, 1_000 * 2 ** Math.min(attempt, 4)) + Math.floor(Math.random() * 400);
        setStatus("reconnecting");
        retryTimer = setTimeout(() => void connect(), delayMs);
      });
    };

    void connect();

    return () => {
      cancelled = true;
      ticketAbort.abort();
      if (retryTimer) clearTimeout(retryTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [token]);

  return { status, ticksBySymbol, seriesBySymbol, alerts, setAlerts };
}
