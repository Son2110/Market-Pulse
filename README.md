<p align="center">
  <img src="docs/assets/marketpulse-banner.svg" alt="MarketPulse VN — Vietnamese market intelligence, connected by events" width="100%">
</p>

<h1 align="center">MarketPulse VN</h1>

<p align="center"><strong>Full-stack, event-aware market intelligence platform for Vietnam — built with strict data provenance, durable ingestion, and compliance-first boundaries</strong></p>

<p align="center">
  <a href="https://github.com/Son2110/Market-Pulse/actions/workflows/app-ci.yml"><img src="https://github.com/Son2110/Market-Pulse/actions/workflows/app-ci.yml/badge.svg" alt="Application CI"></a>
  <a href="https://github.com/Son2110/Market-Pulse/actions/workflows/docs-ci.yml"><img src="https://github.com/Son2110/Market-Pulse/actions/workflows/docs-ci.yml/badge.svg" alt="Documentation CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/Node.js-22-339933.svg" alt="Node.js 22">
  <img src="https://img.shields.io/badge/React-19-61DAFB.svg" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6.svg" alt="TypeScript 5.9">
  <img src="https://img.shields.io/badge/MongoDB-8.0-47A248.svg" alt="MongoDB 8.0">
  <img src="https://img.shields.io/badge/Python-3.12-3776AB.svg" alt="Python 3.12">
</p>

> **Project status · 29/12/2026:** Core phases 1–8 are merged on `main`, including the modular monolith refactor, `@marketpulse/contracts`, BE Ports & Adapters + FE `fetchJson`/`useAsyncResource`, VN30 breadth/movers analytics, ranked observed search, `react-router` v7 SPA, multi-stage non-root Docker Compose stack, synthetic Gold Quotes (`/gold`), link-only Market News (`/news`), opt-in `scheduler` profile, and **Event-Driven Real-Time Watchlist & Threshold Alerts** (WebSockets `ws`, Redis Streams + Pub/Sub, MongoDB 8.0 Native Time Series, anti-storm cooldown + rate limiting). Bounded local real-data acceptance is recorded in [REAL_DATA_CORE_AUDIT.md](docs/REAL_DATA_CORE_AUDIT.md). Per the [26/10/2026 scope amendment](docs/PRD.md), the entire **AI/ML price-forecast (P5)** scope is cancelled.

MarketPulse VN brings Vietnamese equities, market indices, synthetic gold benchmarks, watchlists, and link-only financial news into one traceable research workflow. Every market figure carries explicit provenance (`source`, currency/unit, `Asia/Ho_Chi_Minh` timezone, `sourceAsOf` vs `collectedAt`, and `freshness`), and nearby news is presented strictly as context — never as causation or investment advice.

## UI Screenshots

Captured locally with Playwright against the synthetic `fixture` demo stack (no external market data):

| Stock Detail (`/stocks/FPT`, 1280×800) | Market Overview (`/market`, 1280×800) |
|---|---|
| ![Stock Detail FPT screenshot](docs/assets/screenshots/stock-detail.png) | ![Market Overview VN-Index screenshot](docs/assets/screenshots/market-overview.png) |
| **Link-Only Market News (`/news`, 1280×800)** | **Mobile Search (`/`, 390×844)** |
| ![Link-only Market News screenshot](docs/assets/screenshots/news-link-only.png) | <img src="docs/assets/screenshots/mobile-search.png" alt="Mobile Stock Search screenshot" width="260"> |

## Key Features & Routes

| Route | Feature | Mode & Highlights |
|---|---|---|
| `/` | **Stock Search** | Default `fixture` (10 equities) or opt-in `?source=observed` (33 registered equities with `hasData` flag). Exact → prefix → substring/alias ranking (`hasData: true` first), exchange/`hasData` filters, and `localStorage`-safe recent searches (cap 5/source). |
| `/stocks/:symbol` | **Stock Detail & Chart** | SVG daily closing-price chart preserving weekend/missing gaps, exact decimal OHLC strings, `Volume` (`shares`), exact `BigInt` `change`/`change%`, and `ObservedCollectionStatus` diagnostics on observed mode. |
| `/market` | **VN-Index & VN30 Overview** | SVG VN-Index chart plus single-batch `/api/observed/assets/latest` snapshot: **VN30 basket breadth** (with mixed-date warning), **Top 5 Movers** (gainers/losers/volume via `BigInt`), and a WAI-ARIA multi-column sortable table. |
| `/watchlists` | **Real-Time Watchlists & Alerts** | Authenticated per-user list (max 10 symbols), observed summary strip, exact-`BigInt` sorting, **live synthetic tick stream over WebSocket (`/ws`)**, inline SVG sparklines from MongoDB 8.0 Time Series, and **threshold price alerts** (`above`/`below`, cooldown, anti-storm rate limiting). |
| `/news` | **Link-Only Market News** | Synthetic Vietnamese market news feed (`GET /api/news`) strictly limited to metadata (`title`, `sourceName`, HTTPS `canonicalUrl`, `publishedAt`, `relatedSymbols`) — **zero full-text/body storage** — with accent-insensitive search and symbol/source filters. |
| `/gold` | **Synthetic Gold Quotes** | Feature-flagged behind `GOLD_READS_ENABLED=false` (returns `404` when off). Unit toggle (`vnd_per_tael` / `vnd_per_chi`), `spread_inverted` warning, bounded 32-day history panel, and explicit `SYNTHETIC FIXTURE` labeling. |
| `/account` | **Local Auth** | `scrypt` password hashing, SHA-256 session tokens with MongoDB TTL, per-route rate limiting, and tab-scoped session storage. |

## Technical Highlights

- **Shared Contract & Design Patterns:** `@marketpulse/contracts` (JSON Schema + Ajv, zero extra runtime dependencies) drives validation across the Express API, MongoDB validators (`toMongoJsonSchema`), Python collector, and React frontend from a single symbol registry. Backend applies **Ports & Adapters (Repository Pattern)** with a shared `no-store` HTTP read helper; frontend applies a **Template Method HTTP Gateway** (`fetchJson`) and **`useAsyncResource` custom hook state machine** — while intentionally keeping `fixture` and `observed` reads separate to prevent silent fallback.
- **Durable, Idempotent Ingestion Pipeline:** Internal ingestion (`POST /internal/ingestion/deliveries`) writes outbox records to MongoDB, dispatches via Redis 7.4 / BullMQ, and reconciles revisions in a separate worker process with deterministic winning precedence, idempotent replay, and a 90-day partial TTL on terminal deliveries.
- **Exact Numeric & Provenance Discipline:** Price deltas and mover rankings use exact decimal strings and `BigInt` arithmetic (no floating-point rounding drift). Returns are withheld whenever `adjustmentBasis` is `"unknown"` or `"not_applicable"`. Missing observations stay blank rather than interpolated.
- **Resilient Startup, Observability & Non-Root Containers:** Multi-stage Dockerfiles run as non-root users (`api`/`worker` uid `1000`, `web` Nginx uid `101` serving runtime `/env-config.js`, `collector` uid `10001`). API adds `X-Request-Id` correlation, redacted structured JSON access logs, zero-dependency Prometheus `/metrics`, strict `/health/ready` vs fixture-surviving `/health/read-ready`, `/health/capabilities`, and fail-closed `DEFAULT_MARKET_SOURCE=observed` checks.
- **Event-Driven Real-Time Engine:** Hybrid **Redis Streams** (`mp:ticks:stream`, `XREADGROUP`/`XACK`, `MAXLEN ~ 10000`) + **Redis Pub/Sub** fan-out, **MongoDB 8.0 Native Time Series** (`realtime_price_ticks`, 7-day TTL), **edge-triggered threshold alerts** (`SET NX EX` cooldown + per-user sliding-minute cap), and **`ws@8.23.4` WebSocket Gateway** secured by single-use `GETDEL` tickets, 30s heartbeat, and `bufferedAmount` backpressure shedding (`64 KB` / `256 KB`).
- **Automated Quality Gates:** ESLint (`--max-warnings=0`), TypeScript strict typecheck, **279** Node/TSX unit tests, Python contract, collector & OpenAPI checks, Docker Compose build + Nginx `/ws` & runtime fail-closed smoke tests, A4 dependency recovery + real MongoDB 8.0/Redis 7.4/WS integration tests, and Playwright E2E coverage at both `1440px` desktop and `320px` mobile viewports.

## 1-Minute Local Demo

Requires Docker Desktop (Compose v2). No host Node.js, Python, provider API keys, or seed credentials are needed.

```powershell
docker compose --env-file .env.example up --build --detach --wait
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Verify all 5 services are healthy with `docker compose --env-file .env.example ps` and [API readiness](http://127.0.0.1:3001/health/ready) returns `ready`.

Quick walkthrough:

1. **Search & Detail:** Search **FPT** on `/` and open **Xem chi tiết & biểu đồ ngày** to inspect the closing-price chart, OHLCV table, `VND`, `UTC+7`, and synthetic/freshness badges.
2. **Market Overview:** Open **Tổng quan** (`/market`) for VN-Index (`1,308` fixture points, currency not applicable).
3. **Link-Only News:** Open **Tin tức** (`/news`) to filter synthetic headlines by keyword, source, or symbol pill — articles store metadata and external links only.
4. **Account & Watchlist:** Register any local demo email/password (15–128 chars) on **Tài khoản**, create a list on **Theo dõi**, add **FPT**, and reload to confirm MongoDB persistence.
5. **Stop cleanly:** `docker compose --env-file .env.example stop` (preserves MongoDB/Redis volumes; avoid `down --volumes` for routine restarts).

### Optional Modes (Local Only)

- **Synthetic Gold UI:** set `GOLD_READS_ENABLED=true` in a local ignored `.env` (defaults to `false`; returns `404` when disabled).
- **Observed Data Mode:** set `OBSERVED_READS_ENABLED=true` and `DEFAULT_MARKET_SOURCE=observed` (requires valid `INGESTION_SECRET`). A fresh clone contains no stored observed data; see [LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md).
- **Opt-In Single-Date EOD Profile (`scheduler`):** `compose.yaml` defines a default-off, `restart: "no"` `scheduler` profile running `collector.eod_cli` with `--enable-eod`, `--delay-seconds`, `--continue-on-symbol-error`, and `--lock-file /tmp/marketpulse-eod.lock`. It never starts automatically, fails closed without `EOD_TARGET_DATE`, and requires a collector runtime with optional `vnstock` installed (not bundled in the default image).

```powershell
# Example manual invocation in Local Personal Mode (never enabled on default stack or CI)
$env:EOD_TARGET_DATE="2026-12-24"
docker compose --profile scheduler run --rm scheduler
```

## Architecture

```mermaid
flowchart LR
  Web["React 19 + react-router v7<br/>Nginx (uid 101) + /env-config.js + /ws"] --> API["Express API + ws Gateway (uid 1000)<br/>7 domain barrels + GETDEL tickets"]
  Fixture["Packaged synthetic fixtures<br/>market + link-only news"] --> API
  API --> Mongo["MongoDB 8.0<br/>ordinary collections + Time Series (7d TTL)"]
  API --> Redis["Redis 7.4<br/>BullMQ + Streams + Pub/Sub"]
  Collector["Python 3.12 collector (uid 10001)<br/>fixture CLI / opt-in eod_cli"] -->|authenticated ingestion| API
  Redis --> Worker["Node worker (uid 1000)<br/>outbox + Stream consumer + Alert Engine"]
  Worker -->|micro-batch ticks & alerts| Mongo
  Worker -->|Pub/Sub fan-out| Redis
```

Read the active architecture and schema references in [docs/srs/ARCHITECTURE.md](docs/srs/ARCHITECTURE.md), [docs/srs/DATABASE.md](docs/srs/DATABASE.md), and [docs/srs/API_CONTRACTS.md](docs/srs/API_CONTRACTS.md).

## Data Ethics, Compliance & Scope Boundaries

MarketPulse VN explicitly separates **public portfolio demonstration** from **private local experimentation** so the codebase stays technically authentic without claiming unlicensed data rights:

| Boundary | Public / Portfolio Demo Mode (Default) | Opt-In Local Personal Mode | Still Closed (Requires Commercial Rights) |
|---|---|---|---|
| **Market Data (Equities / VN-Index)** | Packaged synthetic `fixture` (`10` equities + `VNINDEX`), clearly labeled not market data. | `DEFAULT_MARKET_SOURCE=observed` + manual single-date `collector.eod_cli` run (`FPT`, `VNINDEX`, VN30 registry). | Public redisplay of HOSE/HNX data or automated daily cron (client libraries like `vnstock` do not confer exchange redistribution rights; commercial HOSE/HNX data feed licensing is required). |
| **Gold Quotes (`/gold`)** | Disabled by default (`GOLD_READS_ENABLED=false` → `404`); synthetic fixture only when toggled on. | Local synthetic contract & API testing. | Live SJC/PNJ automated collector (`P1.3B`) and public redistribution without vendor agreements. |
| **Market News (`/news`)** | **Link-only** synthetic catalog: headline, source attribution, timestamp, related symbols, and HTTPS link — zero full-text/body storage (aligned with Vietnam IP Law Articles 15 & 25 principles). | Same strict link-only metadata contract. | Full-text scraping, body storage, or RSS redistribution without publisher content licensing (`P2.2`). |
| **AI / Forecasts** | **Cancelled (P5)** — no price/probability predictions, training, backtests, or buy/sell recommendations. | Same. | Non-forecast classification/summary remains optional and deferred. |

## Repository Guide

| Document | What it covers |
|---|---|
| [Active SRS index](docs/srs/INDEX.md) | Source-of-truth navigation across active specs, guides, and archives. |
| [Active PRD](docs/srs/PRD.md) | Current scope (26/10/2026 amendment), FR-01–FR-18 statuses, and honesty rules. |
| [System Architecture](docs/srs/ARCHITECTURE.md) | Modular monolith layout, domain barrels, A4 failure matrix, and ADRs. |
| [Database Specification](docs/srs/DATABASE.md) | MongoDB 8.0 collections, `_id`/indexes/validators, TTL, and Redis role. |
| [API Contracts](docs/srs/API_CONTRACTS.md) | Canonical endpoints, feature flags, cache headers, and error codes. |
| [OpenAPI 3.1 Specification](docs/openapi.json) | Machine-readable API contract covering all health, metrics, auth, market, gold, news, and ingestion endpoints. |
| [Active Roadmap](docs/srs/ROADMAP.md) | Phases 1–7 delivery record and remaining external legal/data gates. |
| [Real-Data Core Audit](docs/REAL_DATA_CORE_AUDIT.md) | Bounded local real-data acceptance metadata (27/12/2026) and prior audits. |
| [Local Development](docs/LOCAL_DEVELOPMENT.md) | Compose startup, host mode, env overrides, and collector usage. |
| [Data Contract](docs/DATA_CONTRACT.md) | Canonical v1/v2 schemas, provenance invariants, and offline validators. |
| [CI/CD & Docs Portal](docs/CI_CD.md) | GitHub Actions checks, runtime Nginx smoke tests, and Pages build. |
| [Original Project Brief](MarketPulse_VN_Project_Documentation.md) | Full Vietnamese source requirements, preserved unchanged. |

## Verification Commands

```sh
# Python schema, fixture, and collector checks
python -m pip install -r requirements-dev.txt
python scripts/validate_market_data.py
python scripts/check_docs.py
python -m unittest discover -s tests -v
python -m unittest discover -s services/collector/tests -v

# Node.js / TypeScript checks
npm ci
npm run lint
npm run typecheck
npm run test:unit
npm run build

# Docker Compose validation (default & opt-in scheduler profile)
docker compose config -q
docker compose --profile scheduler config -q
```

## Responsible Use & License

MarketPulse VN is a portfolio and engineering research project. It is **not** an investment adviser, broker, or live trading feed. Data shown in default mode is synthetic demonstration data; default `/news` links use RFC 2606 `.invalid` placeholder URLs rather than live third-party articles. Market association is never presented as causation.

Source code is licensed under the [MIT License](LICENSE). That license covers only this repository's source code and packaged documentation — it does **not** grant redistribution or commercial rights over third-party market data, exchange feeds, or linked external articles.
