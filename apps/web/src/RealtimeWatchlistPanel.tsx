import { useEffect, useState, type FormEvent } from "react";
import { isPositiveCanonicalDecimal } from "@marketpulse/contracts/validation";
import { useRealtimeWatchlist } from "./hooks/useRealtimeWatchlist.js";
import {
  REALTIME_TICK_LABEL,
  RealtimeError,
  createAlertRule,
  deleteAlertRule,
  listAlertRules,
  realtimeErrorMessage,
  sparklinePoints,
  updateAlertRule,
  type AlertCondition,
  type AlertRule,
} from "./realtime.js";

const formatVnd = (value: string) => {
  const num = Number(value);
  return Number.isFinite(num) ? `${new Intl.NumberFormat("vi-VN").format(num)} VND` : `${value} VND`;
};

const formatClock = (iso: string) =>
  new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(iso));

const STATUS_LABELS = {
  idle: "Chưa kết nối",
  connecting: "Đang kết nối WS…",
  connected: "WebSocket đã kết nối",
  reconnecting: "Đang kết nối lại…",
  disabled: "Luồng đang tắt trên máy chủ",
} as const;

export default function RealtimeWatchlistPanel({
  token,
  symbols,
}: {
  token: string;
  symbols: readonly string[];
}) {
  const { status, ticksBySymbol, seriesBySymbol, alerts } = useRealtimeWatchlist(token, symbols);
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [rulesStatus, setRulesStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const [symbol, setSymbol] = useState(symbols[0] ?? "FPT");
  const [condition, setCondition] = useState<AlertCondition>("above");
  const [thresholdPrice, setThresholdPrice] = useState("103000");
  const [cooldownSeconds, setCooldownSeconds] = useState("60");

  useEffect(() => {
    if (symbols.length > 0 && !symbols.includes(symbol)) setSymbol(symbols[0]!);
  }, [symbols, symbol]);

  const disabled = status === "disabled";

  useEffect(() => {
    if (disabled) return;
    const controller = new AbortController();
    void listAlertRules(token, controller.signal).then((items) => {
      if (!controller.signal.aborted) setRules(items);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (!(error instanceof RealtimeError && error.kind === "disabled")) {
        setRulesStatus(realtimeErrorMessage(error));
      }
    });
    return () => controller.abort();
  }, [token, disabled]);

  async function submitRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || status === "disabled") return;
    const trimmedThreshold = thresholdPrice.trim();
    const cooldown = Number(cooldownSeconds);
    if (!isPositiveCanonicalDecimal(trimmedThreshold)) {
      setRulesStatus("Ngưỡng giá phải là số thập phân dương hợp lệ (ví dụ: 103000).");
      return;
    }
    if (!Number.isInteger(cooldown) || cooldown < 5 || cooldown > 86_400) {
      setRulesStatus("Cooldown phải là số nguyên từ 5 đến 86400 giây.");
      return;
    }
    setBusy(true);
    setRulesStatus("");
    try {
      const created = await createAlertRule(token, {
        symbol,
        condition,
        thresholdPrice: trimmedThreshold,
        cooldownSeconds: cooldown,
      });
      setRules((prev) => [created, ...prev]);
      setRulesStatus(`Đã tạo cảnh báo ${created.symbol} ${created.condition === "above" ? "≥" : "≤"} ${formatVnd(created.thresholdPrice)}.`);
    } catch (error) {
      setRulesStatus(realtimeErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function toggleRule(rule: AlertRule) {
    if (busy) return;
    setBusy(true);
    setRulesStatus("");
    try {
      const updated = await updateAlertRule(token, rule.id, { enabled: !rule.enabled });
      setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setRulesStatus(updated.enabled ? `Đã bật cảnh báo ${updated.symbol}.` : `Đã tạm dừng cảnh báo ${updated.symbol}.`);
    } catch (error) {
      setRulesStatus(realtimeErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function removeRule(rule: AlertRule) {
    if (busy) return;
    setBusy(true);
    setRulesStatus("");
    try {
      await deleteAlertRule(token, rule.id);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      setRulesStatus(`Đã xóa cảnh báo ${rule.symbol}.`);
    } catch (error) {
      setRulesStatus(realtimeErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const ruleOptions = symbols.length > 0 ? symbols : ["FPT", "VCB", "HPG"];

  return (
    <section className="wl-card rt-panel" aria-labelledby="rt-heading">
      <div className="rt-header">
        <div>
          <p className="eyebrow">Event-Driven Stream · Redis Streams + Time-Series</p>
          <h2 id="rt-heading">Theo dõi thời gian thực &amp; cảnh báo giá</h2>
        </div>
        <span className={`rt-status-pill rt-status-${status}`} role="status" aria-live="polite">
          {STATUS_LABELS[status]}
        </span>
      </div>

      <div className="demo-notice rt-notice">
        <span aria-hidden="true">ⓘ</span>
        <div>
          <strong>{REALTIME_TICK_LABEL}</strong>
          <p>Dữ liệu mô phỏng qua WebSocket (ticket 1 lần), lưu trữ MongoDB 8.0 Time Series (TTL 7 ngày) và đánh giá ngưỡng bằng edge-crossing + Redis cooldown chống alert storm. Không phải giá sàn thật hay lời khuyên đầu tư.</p>
        </div>
      </div>

      {status === "disabled" ? (
        <p className="small muted rt-empty">Bật <code>REALTIME_STREAM_ENABLED=true</code> trên API và Worker để kích hoạt luồng mô phỏng và cảnh báo giá.</p>
      ) : (
        <>
          {symbols.length > 0 && (
            <div className="rt-ticker-grid" role="region" aria-label="Giá mô phỏng trực tiếp">
              {symbols.map((sym) => {
                const tick = ticksBySymbol[sym];
                const series = seriesBySymbol[sym] ?? [];
                const points = sparklinePoints(series);
                return (
                  <div key={sym} className="rt-ticker-card">
                    <div className="rt-ticker-top">
                      <strong>{sym}</strong>
                      <span className="small muted">{tick ? formatClock(tick.ts) : "—"}</span>
                    </div>
                    <div className="rt-ticker-price">{tick ? formatVnd(tick.price) : "Đang chờ tick…"}</div>
                    {points && (
                      <svg className="rt-sparkline" viewBox="0 0 120 28" role="img" aria-label={`Biểu đồ tick mô phỏng ${sym}`}>
                        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.75" />
                      </svg>
                    )}
                    <div className="small muted">{tick ? `KL mô phỏng: ${tick.volume.toLocaleString("vi-VN")} cp` : "simulated · UTC+7"}</div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="rt-alerts-grid">
            <div className="rt-section">
              <h3>Quản lý cảnh báo theo ngưỡng</h3>
              <form className="rt-alert-form" onSubmit={(e) => void submitRule(e)}>
                <label>
                  Mã
                  <select value={symbol} disabled={busy} onChange={(e) => setSymbol(e.target.value)}>
                    {ruleOptions.map((sym) => <option key={sym} value={sym}>{sym}</option>)}
                  </select>
                </label>
                <label>
                  Điều kiện
                  <select value={condition} disabled={busy} onChange={(e) => setCondition(e.target.value as AlertCondition)}>
                    <option value="above">Vượt lên (≥)</option>
                    <option value="below">Giảm xuống (≤)</option>
                  </select>
                </label>
                <label>
                  Ngưỡng (VND)
                  <input value={thresholdPrice} disabled={busy} onChange={(e) => setThresholdPrice(e.target.value)} inputMode="decimal" placeholder="103000" />
                </label>
                <label>
                  Cooldown (s)
                  <input value={cooldownSeconds} disabled={busy} onChange={(e) => setCooldownSeconds(e.target.value)} inputMode="numeric" placeholder="60" />
                </label>
                <button type="submit" className="primary-button" disabled={busy}>Tạo cảnh báo</button>
              </form>
              {rulesStatus && <p className="small rt-feedback" role="status" aria-live="polite">{rulesStatus}</p>}
              {rules.length === 0 ? (
                <p className="small muted">Chưa có quy tắc cảnh báo nào.</p>
              ) : (
                <ul className="rt-rule-list">
                  {rules.map((rule) => (
                    <li key={rule.id} className="rt-rule-item">
                      <div>
                        <strong>{rule.symbol}</strong> {rule.condition === "above" ? "≥" : "≤"} {formatVnd(rule.thresholdPrice)}
                        <span className="small muted"> · cooldown {rule.cooldownSeconds}s · {rule.enabled ? "Đang bật" : "Tạm dừng"}</span>
                      </div>
                      <div className="rt-rule-actions">
                        <button type="button" className="secondary-button" disabled={busy} onClick={() => void toggleRule(rule)}>
                          {rule.enabled ? "Tạm dừng" : "Bật"}
                        </button>
                        <button type="button" className="secondary-button wl-danger" disabled={busy} onClick={() => void removeRule(rule)}>
                          Xóa
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rt-section">
              <h3>Cảnh báo vừa kích hoạt</h3>
              {alerts.length === 0 ? (
                <p className="small muted">Chưa có cảnh báo nào được kích hoạt.</p>
              ) : (
                <ul className="rt-event-list" aria-live="polite">
                  {alerts.map((evt) => (
                    <li key={evt.id} className="rt-event-item">
                      <strong>{evt.symbol}</strong> chạm {formatVnd(evt.triggeredPrice)} ({evt.condition === "above" ? "≥" : "≤"} {formatVnd(evt.thresholdPrice)})
                      <span className="small muted"> · {formatClock(evt.triggeredAt)} (UTC+7)</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
