import type { AccountSession, AccountState } from "./auth-session.js";
import { DEFAULT_MARKET_SOURCE } from "./market-source.js";
import { fetchObservedHistory, fetchObservedLatestBatch, fetchObservedLatestWindow, observedCloseChange, observedErrorMessage, type ObservedCandle, type ObservedCloseChange, type ObservedHistory } from "./observed-detail.js";
import { compareExactReturn } from "./observed-hot-basket.js";
import { fetchHistory, detailErrorMessage, type HistoryResponse } from "./stock-detail.js";
import { fetchSearch, errorMessage, queryError, type SearchResponse, type SearchSource } from "./stock-search.js";
import { DEFAULT_SYMBOL_REGISTRY, equityProfile, type SymbolRegistry } from "./symbol-registry.js";
import { fetchWatchlist, mutateWatchlist, WatchlistError, watchlistErrorMessage, type Watchlist, type WatchlistMutation } from "./watchlist-api.js";

export type WatchlistMode = { kind: SearchSource } | { kind: "invalid"; message: string };
/** Resolves the watchlist mode from URL query parameters, falling back to defaultSource. */
export function watchlistMode(search: string, defaultSource: SearchSource = DEFAULT_MARKET_SOURCE): WatchlistMode {
  const parameters = new URLSearchParams(search);
  const invalid: WatchlistMode = { kind: "invalid", message: "Nguồn danh sách theo dõi không hợp lệ. Chọn một nguồn bên dưới." };
  if ([...parameters.keys()].some(key => key !== "source" || parameters.getAll(key).length !== 1)) return invalid;
  const source = parameters.get("source");
  if (source === null) return { kind: defaultSource };
  if (source === "fixture") return { kind: "fixture" };
  return source === "observed" ? { kind: "observed" } : invalid;
}
/** Builds a watchlist URL, preserving explicit source when overriding defaultSource. */
export function watchlistHref(source: SearchSource, defaultSource: SearchSource = DEFAULT_MARKET_SOURCE): string {
  if (source === "observed") return "/watchlists?source=observed";
  return defaultSource === "observed" ? "/watchlists?source=fixture" : "/watchlists";
}
export type WatchlistRowState = { phase: "loading" | "ready" | "error" | "unsupported"; response: HistoryResponse | null; observedResponse: ObservedHistory | null; observedCandle?: ObservedCandle | null; observedPreviousCandle?: ObservedCandle | null; message: string };
export interface WatchlistState {
  phase: "blocked" | "loading" | "ready" | "error" | "reconciling";
  list: Watchlist | null; busy: boolean; notice: string;
  search: { phase: "initial" | "loading" | "ready" | "error"; query: string; response: SearchResponse | null; message: string };
  rows: Record<string, WatchlistRowState>;
}
const empty = (): WatchlistState => ({ phase: "blocked", list: null, busy: false, notice: "", search: { phase: "initial", query: "", response: null, message: "" }, rows: {} });
export interface WatchlistServices {
  read: typeof fetchWatchlist; write: typeof mutateWatchlist; search: typeof fetchSearch; history: typeof fetchHistory;
  observedLatestWindow?: typeof fetchObservedLatestWindow; observedHistory?: typeof fetchObservedHistory;
  observedLatestBatch?: typeof fetchObservedLatestBatch;
}
export type WatchlistSortKey = "saved" | "changePercent" | "volume";
export interface WatchlistObservedSummary {
  stored: number;
  advancing: number;
  declining: number;
  unchanged: number;
  noChangeData: number;
  uncollected: number;
  total: number;
  dateRange: { first: string; last: string } | null;
  hasMixedDates: boolean;
}

function rowObservedDelta(row: WatchlistRowState | undefined): ObservedCloseChange | null {
  if (!row || row.phase !== "ready" || !row.observedCandle || !row.observedPreviousCandle) return null;
  const basis: string | undefined = row.observedCandle.adjustmentBasis;
  const prevBasis: string | undefined = row.observedPreviousCandle.adjustmentBasis;
  if (basis === "unknown" || basis === "not_applicable") return null;
  if (prevBasis === "unknown" || prevBasis === "not_applicable") return null;
  if (basis !== undefined && prevBasis !== undefined && basis !== prevBasis) return null;
  return observedCloseChange(row.observedCandle.close, row.observedPreviousCandle.close);
}

const rowHasVolume = (row: WatchlistRowState | undefined): row is WatchlistRowState & { observedCandle: ObservedCandle & { volume: number; volumeUnit: "shares" } } =>
  !!row && row.phase === "ready" && !!row.observedCandle && row.observedCandle.volume !== null && row.observedCandle.volumeUnit === "shares";

/** Summarizes loaded observed watchlist rows without assuming uncollected or unloaded symbols. */
export function watchlistObservedSummary(
  symbols: readonly string[],
  rows: Record<string, WatchlistRowState>,
): WatchlistObservedSummary {
  let stored = 0;
  let advancing = 0;
  let declining = 0;
  let unchanged = 0;
  let noChangeData = 0;
  let uncollected = 0;
  const dates = new Set<string>();
  for (const symbol of symbols) {
    const row = rows[symbol];
    if (!row || row.phase !== "ready" || !row.observedCandle) {
      uncollected++;
      continue;
    }
    stored++;
    dates.add(row.observedCandle.tradingDate);
    const delta = rowObservedDelta(row);
    if (!delta) noChangeData++;
    else if (delta.direction === "up") advancing++;
    else if (delta.direction === "down") declining++;
    else unchanged++;
  }
  const sortedDates = [...dates].sort();
  return {
    stored,
    advancing,
    declining,
    unchanged,
    noChangeData,
    uncollected,
    total: symbols.length,
    dateRange: sortedDates.length > 0 ? { first: sortedDates[0]!, last: sortedDates[sortedDates.length - 1]! } : null,
    hasMixedDates: sortedDates.length > 1,
  };
}

/** Sorts observed watchlist symbols deterministically, keeping missing/unloaded rows last. */
export function sortWatchlistSymbols(
  symbols: readonly string[],
  rows: Record<string, WatchlistRowState>,
  sort: WatchlistSortKey,
): string[] {
  if (sort === "saved") return [...symbols];
  return [...symbols].sort((a, b) => {
    const ra = rows[a];
    const rb = rows[b];
    if (sort === "volume") {
      const aHas = rowHasVolume(ra);
      const bHas = rowHasVolume(rb);
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (!aHas || !bHas) return a.localeCompare(b);
      return (rb.observedCandle.volume - ra.observedCandle.volume) || a.localeCompare(b);
    }
    const da = rowObservedDelta(ra);
    const db = rowObservedDelta(rb);
    if ((da !== null) !== (db !== null)) return da !== null ? -1 : 1;
    if (!da || !db) return a.localeCompare(b);
    return compareExactReturn(
      { close: rb!.observedCandle!.close, previousClose: rb!.observedPreviousCandle!.close },
      { close: ra!.observedCandle!.close, previousClose: ra!.observedPreviousCandle!.close },
    ) || a.localeCompare(b);
  });
}

export class WatchlistSession {
  state = empty();
  private listeners = new Set<(state: WatchlistState) => void>();
  private identity: { token: string; owner: string } | null = null;
  private generation = 0;
  private controllers = new Set<AbortController>();
  private searchController: AbortController | null = null;
  private rowControllers = new Map<string, AbortController>();
  private readonly services: Required<WatchlistServices>;
  constructor(
    private readonly account: AccountSession,
    services: WatchlistServices = { read: fetchWatchlist, write: mutateWatchlist, search: fetchSearch, history: fetchHistory },
    private readonly source: SearchSource = "fixture",
    private readonly registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY,
  ) {
    this.services = { observedLatestWindow: fetchObservedLatestWindow, observedHistory: fetchObservedHistory, observedLatestBatch: fetchObservedLatestBatch, ...services };
  }
  subscribe(listener: (state: WatchlistState) => void): () => void { this.listeners.add(listener); listener(this.state); return () => { this.listeners.delete(listener); }; }
  private update(patch: Partial<WatchlistState>): void { this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(this.state); }
  stop(): void {
    this.generation++; for (const controller of this.controllers) controller.abort(); this.controllers.clear();
    this.rowControllers.clear(); this.searchController = null; this.identity = null; this.update(empty());
  }
  acceptAccount(state: AccountState): void {
    const identity = state.phase === "authenticated" && state.session && state.user ? { token: state.session.token, owner: state.user.id } : null;
    if (!identity) { this.stop(); return; }
    if (identity.token === this.identity?.token && identity.owner === this.identity.owner) return;
    this.stop(); this.identity = identity; void this.load();
  }
  private current(generation: number): boolean {
    if (generation !== this.generation || !this.identity) return false;
    if (this.account.checkExpiry()) return false;
    const state = this.account.state;
    return state.phase === "authenticated" && state.session?.token === this.identity.token && state.user?.id === this.identity.owner;
  }
  private controller(): AbortController { const controller = new AbortController(); this.controllers.add(controller); return controller; }
  private sessionError(error: unknown, token: string): boolean {
    if (error instanceof WatchlistError && error.code === "session") { this.account.invalidate(token); return true; }
    return false;
  }
  private commit(list: Watchlist | null, notice: string): void {
    this.searchController?.abort(); this.searchController = null;
    for (const controller of this.rowControllers.values()) { controller.abort(); this.controllers.delete(controller); }
    this.rowControllers.clear();
    const symbols = list?.symbols ?? [];
    if (this.source === "observed") {
      const initialRows: Record<string, WatchlistRowState> = {};
      const supported: string[] = [];
      for (const symbol of symbols) {
        if (!equityProfile(symbol, this.registry)) {
          initialRows[symbol] = { phase: "unsupported", response: null, observedResponse: null, observedCandle: null, message: "Mã ngoài phạm vi danh mục cổ phiếu observed trong registry. Không chuyển sang dữ liệu minh họa." };
        } else {
          supported.push(symbol);
        }
      }
      this.update({ list, phase: "ready", busy: false, rows: initialRows, notice, search: empty().search });
      if (supported.length > 0) void this.loadObservedBatch(supported);
      return;
    }
    this.update({ list, phase: "ready", busy: false, rows: {}, notice, search: empty().search });
    for (const symbol of symbols) void this.loadRow(symbol);
  }
  async load(reconcile = false): Promise<void> {
    const generation = this.generation;
    if (!this.current(generation) || (this.state.busy && !reconcile)) return;
    const token = this.identity!.token, controller = this.controller();
    this.searchController?.abort(); this.searchController = null;
    this.update({ phase: reconcile ? "reconciling" : "loading", list: null, rows: {}, busy: true, notice: reconcile ? "Chưa xác nhận thay đổi. Đang đọc lại danh sách từ máy chủ…" : "Đang tải danh sách…" });
    try {
      const list = await this.services.read(token, controller.signal);
      if (this.current(generation)) this.commit(list, reconcile ? "Đã đọc lại danh sách. Hãy kiểm tra kết quả trước khi thao tác tiếp." : "Đã tải danh sách.");
    } catch (error) {
      if (!this.current(generation)) return;
      if (!this.sessionError(error, token)) this.update({ phase: "error", busy: false, list: null, rows: {}, notice: `${watchlistErrorMessage(error)} Hãy tải lại danh sách trước khi thao tác.` });
    } finally { this.controllers.delete(controller); }
  }
  async mutate(mutation: WatchlistMutation): Promise<void> {
    const generation = this.generation;
    if (!this.current(generation) || this.state.phase !== "ready" || this.state.busy) return;
    if (mutation.kind === "create" ? this.state.list !== null : mutation.id !== this.state.list?.id) return;
    const token = this.identity!.token, controller = this.controller();
    this.update({ busy: true, notice: "Đang lưu thay đổi…" });
    try {
      const list = await this.services.write(token, mutation, controller.signal);
      if (this.current(generation)) this.commit(list, mutation.kind === "delete" ? "Đã xóa danh sách." : "Đã lưu thay đổi trên máy chủ.");
    } catch (error) {
      if (!this.current(generation)) return;
      if (this.sessionError(error, token)) return;
      if (error instanceof WatchlistError && error.code === "input") this.update({ busy: false, notice: watchlistErrorMessage(error) });
      else await this.load(true);
    } finally { this.controllers.delete(controller); }
  }
  async search(query: string): Promise<void> {
    const generation = this.generation;
    if (!this.current(generation) || this.state.phase !== "ready" || !this.state.list || this.state.busy) return;
    this.searchController?.abort();
    const invalid = queryError(query);
    if (invalid) { this.searchController = null; this.update({ search: { phase: "error", query, response: null, message: invalid } }); return; }
    const controller = this.controller(); this.searchController = controller;
    this.update({ search: { phase: "loading", query, response: null, message: "Đang tìm cổ phiếu…" } });
    try {
      const response = await this.services.search(query, controller.signal, fetch, 10_000, this.source);
      if (this.current(generation) && this.searchController === controller && this.state.list) this.update({ search: { phase: "ready", query, response, message: response.data.length ? (this.source === "observed" ? `${response.data.length} kết quả trong danh mục observed.` : `${response.data.length} kết quả trong danh mục demo.`) : (this.source === "observed" ? "Chưa tìm thấy cổ phiếu khớp truy vấn trong danh mục observed." : "Chưa tìm thấy kết quả. Thử mã hoặc tên khác.") } });
    } catch (error) {
      if (this.current(generation) && this.searchController === controller && this.state.list) this.update({ search: { phase: "error", query, response: null, message: errorMessage(error) } });
    } finally { this.controllers.delete(controller); }
  }
  private releaseRowController(symbol: string): void {
    const prior = this.rowControllers.get(symbol);
    if (!prior) return;
    this.rowControllers.delete(symbol);
    for (const active of this.rowControllers.values()) {
      if (active === prior) return;
    }
    prior.abort();
    this.controllers.delete(prior);
  }
  private async loadObservedBatch(symbols: string[]): Promise<void> {
    const generation = this.generation, listId = this.state.list?.id;
    if (!this.current(generation) || this.state.phase !== "ready" || symbols.length === 0) return;
    for (const symbol of symbols) this.releaseRowController(symbol);
    const controller = this.controller();
    const nextRows: Record<string, WatchlistRowState> = { ...this.state.rows };
    for (const symbol of symbols) {
      this.rowControllers.set(symbol, controller);
      nextRows[symbol] = { phase: "loading", response: null, observedResponse: null, observedCandle: null, observedPreviousCandle: null, message: "Đang tải quan sát đã lưu…" };
    }
    this.update({ rows: nextRows });
    const currentRow = (symbol: string) =>
      this.current(generation)
      && this.rowControllers.get(symbol) === controller
      && this.state.phase === "ready"
      && this.state.list?.id === listId
      && !!this.state.list?.symbols.includes(symbol);
    try {
      const batch = await this.services.observedLatestBatch(symbols, controller.signal, fetch, 10_000, this.registry);
      const updated: Record<string, WatchlistRowState> = { ...this.state.rows };
      let changed = false;
      for (const item of batch.data.items) {
        if (!currentRow(item.symbol)) continue;
        changed = true;
        updated[item.symbol] = {
          phase: "ready",
          response: null,
          observedResponse: null,
          observedCandle: item.candle,
          observedPreviousCandle: item.previousCandle,
          message: item.candle ? "" : `Chưa có quan sát ${item.symbol} đã lưu. Không có giá đóng cửa để hiển thị.`,
        };
      }
      if (changed) this.update({ rows: updated });
    } catch (error) {
      const updated: Record<string, WatchlistRowState> = { ...this.state.rows };
      let changed = false;
      const message = observedErrorMessage(error);
      for (const symbol of symbols) {
        if (!currentRow(symbol)) continue;
        changed = true;
        updated[symbol] = { phase: "error", response: null, observedResponse: null, observedCandle: null, observedPreviousCandle: null, message };
      }
      if (changed) this.update({ rows: updated });
    } finally {
      for (const symbol of symbols) {
        if (this.rowControllers.get(symbol) === controller) this.rowControllers.delete(symbol);
      }
      this.controllers.delete(controller);
    }
  }
  /** Loads the latest closing observation for a single watchlist row in fixture or observed mode. */
  async loadRow(symbol: string): Promise<void> {
    const generation = this.generation, listId = this.state.list?.id;
    if (!this.current(generation) || !this.state.list?.symbols.includes(symbol) || this.state.phase !== "ready") return;
    if (this.source === "observed") {
      this.releaseRowController(symbol);
      if (!equityProfile(symbol, this.registry)) {
        this.update({ rows: { ...this.state.rows, [symbol]: { phase: "unsupported", response: null, observedResponse: null, observedCandle: null, observedPreviousCandle: null, message: "Mã ngoài phạm vi danh mục cổ phiếu observed trong registry. Không chuyển sang dữ liệu minh họa." } } });
        return;
      }
      return this.loadObservedBatch([symbol]);
    }
    this.releaseRowController(symbol);
    const controller = this.controller(); this.rowControllers.set(symbol, controller);
    this.update({ rows: { ...this.state.rows, [symbol]: { phase: "loading", response: null, observedResponse: null, message: "Đang tải giá…" } } });
    const currentRow = () => this.current(generation) && this.rowControllers.get(symbol) === controller && this.state.phase === "ready" && this.state.list?.id === listId && !!this.state.list?.symbols.includes(symbol);
    try {
      const response = await this.services.history(symbol, controller.signal);
      if (currentRow()) this.update({ rows: { ...this.state.rows, [symbol]: { phase: "ready", response, observedResponse: null, message: "" } } });
    } catch (error) {
      if (currentRow()) this.update({ rows: { ...this.state.rows, [symbol]: { phase: "error", response: null, observedResponse: null, message: detailErrorMessage(error) } } });
    } finally { this.controllers.delete(controller); }
  }
}
