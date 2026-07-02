# DreamDex Market Data

**Market Intelligence and Whale Radar for DreamDex on Somnia**

[Open the live analytics dashboard](https://dreamdex-pulse.lrmn-dev.workers.dev) | [Explore and trade on DreamDex](https://dreamdex.io)

DreamDex Market Data, abbreviated as DMD, is an independent, public, read-only analytics application for monitoring DreamDex market activity. It turns public market data into live order book views, trade-flow analytics, liquidity metrics, transparent whale labels, historical reports, and read-only on-chain comparisons.

This application never connects a wallet, authenticates a DreamDex account, signs a message, prepares an order, or submits a transaction. Users who want to trade or use the DreamDex protocol should visit [dreamdex.io](https://dreamdex.io).

DreamDex Market Data is a community analytics project. It is not affiliated with or endorsed by DreamDex or DreamDEX S.A.

## Table of contents

- [Why this project exists](#why-this-project-exists)
- [Who it is for](#who-it-is-for)
- [Core features](#core-features)
- [Application pages](#application-pages)
- [How it works](#how-it-works)
- [Analytics methodology](#analytics-methodology)
- [Technology stack](#technology-stack)
- [Repository structure](#repository-structure)
- [Public API](#public-api)
- [Database and scheduled jobs](#database-and-scheduled-jobs)
- [Configuration](#configuration)
- [Local development](#local-development)
- [Testing and validation](#testing-and-validation)
- [Cloudflare deployment](#cloudflare-deployment)
- [Security boundaries](#security-boundaries)
- [Known limitations](#known-limitations)
- [Documentation](#documentation)

## Why this project exists

DreamDex exposes public HTTP and WebSocket market data. Raw feeds are useful for integrations, but they do not directly provide a complete monitoring workspace, retained analytics history, transparent large-trade classification, or reproducible daily and weekly reports.

DreamDex Market Data adds that analysis layer while keeping the product strictly read-only:

1. It discovers active markets from DreamDex instead of hardcoding symbols.
2. It collects public market snapshots every minute into Cloudflare D1.
3. It computes decimal-safe market, liquidity, and trade-flow metrics.
4. It displays direct public WebSocket updates in active browser sessions.
5. It preserves 90 days of analytics history for reports and investigation.
6. It compares DreamDex API metadata with live read-only Somnia contract data.
7. It exposes data gaps and stale sources instead of replacing missing values with fake zeroes.

## Who it is for

- Traders and researchers who want to monitor DreamDex without connecting a wallet.
- Developers validating DreamDex market activity, metadata, liquidity, and public feeds.
- Community members who want reproducible market reports and visible data-quality warnings.
- Analysts who need exact-decimal trade flow, spread, depth, and whale-event data.

## Core features

### Live market telemetry

- Public order book snapshots and incremental updates.
- Public executed-trade feed with aggressor-side labels.
- OHLCV candlestick and volume charts.
- Connection status shown as `LIVE WS`, `REST FALLBACK`, `RECONNECTING`, or `OFFLINE`.
- Automatic REST fallback when the public DreamDex WebSocket cannot be used.
- Visible freshness, stale-data, partial-ingestion, and data-gap states.

### Market analytics

- Midpoint, absolute spread, and spread basis points.
- Bid and ask depth within 0.5%, 1%, and 2% of midpoint.
- Normalized order book imbalance for each depth band.
- VWAP, CVD, buy and sell cost, trade count, mean trade cost, and median trade cost.
- 24-hour movement and volume rankings.
- Five-minute volume-spike detection when sufficient history exists.

### Whale Radar

- Fixed `LARGE TRADE` classification using a configurable USDso threshold.
- Rolling `RELATIVE WHALE` classification based on the previous 24-hour nearest-rank P99 for each market.
- Minimum sample protection before relative classification is enabled.
- Visible threshold and sample count for relative whale events.
- In-app alerts and optional browser notifications.
- No wallet identity inference or maker/taker address display.

### Read-only simulation and on-chain verification

- Local order book slippage simulation for buy and sell aggressor sides.
- Partial-fill and insufficient-liquidity handling.
- Explicit `LOCAL ORDER-BOOK SIMULATION - NOT A DREAMDEX QUOTE` labeling.
- Read-only Somnia `getPoolParams()` calls through `viem.createPublicClient()`.
- API metadata and on-chain parameter comparison with discrepancy reporting.
- Contract explorer links, block number, chain ID, and read timestamp.

### History, reports, and exports

- Ninety days of D1-backed analytics history.
- Previous UTC day reports.
- Previous complete UTC week reports.
- Ingestion completeness, expected minute count, missing minute count, and warnings.
- Filtered CSV trade exports with spreadsheet-formula injection protection.
- JSON report exports.
- Print stylesheet for browser Save as PDF.

## Application pages

| Route | Purpose |
| --- | --- |
| `/` | Market overview, rankings, health, latest prices, spread, depth, trades, and whale activity. |
| `/market/:symbol` | Per-market terminal with chart, order book, executions, analytics, and local slippage simulation. |
| `/whales` | Large-trade and relative-whale tape, filters, aggregates, methodology, and local alerts. |
| `/reports` | Daily and weekly report index, comparison, completeness, exports, and print layout. |
| `/transparency` | Sources, formulas, network configuration, provenance, risks, audit snapshot, and limitations. |

The interface uses a Tactical Telemetry and Industrial Dark visual system with square geometry, monospace typography, semantic tables, keyboard focus states, responsive layouts, accessible chart summaries, and reduced-motion support.

## How it works

DreamDex Market Data is deployed as one Cloudflare Workers application. The Worker serves the React application, handles all `/api/*` requests, runs scheduled ingestion, reads D1, and performs read-only Somnia RPC calls.

```text
                         Active browser session
                                  |
                 +----------------+----------------+
                 |                                 |
                 v                                 v
      DreamDex public WebSocket       DreamDex Market Data Worker
      orderbook, trades, OHLCV           static assets and GET API
                 |                                 |
                 | live validated state            +----> DreamDex public HTTP API
                 |                                 |
                 +------------> React UI <----------+----> Somnia RPC readContract
                                                   |
                                                   v
                                            Cloudflare D1
                                      history, runs, and reports
                                                   ^
                                                   |
                                           UTC Cron Triggers
```

### Browser data flow

1. The client loads initial data from the DreamDex Market Data API.
2. A market page connects directly to the documented public DreamDex WebSocket.
3. Every WebSocket message is validated before it changes client state.
4. A subscription confirmation is followed by a snapshot before incremental updates are accepted.
5. Order book updates replace a price level or remove it when quantity is `0`.
6. Candle updates replace the current timestamp or append a new candle.
7. Connection failure activates bounded REST polling through the Worker API.

### Scheduled ingestion flow

1. The Worker claims a deterministic ingestion run for the scheduled minute.
2. Active markets and currencies are discovered from DreamDex.
3. Tickers, public recent trades, and compact order book metrics are fetched with concurrency limited to four.
4. Zod validates every external payload.
5. Decimal strings remain authoritative while numeric projection columns support indexing and coarse filtering.
6. Trade IDs and minute keys make repeated Cron invocations idempotent.
7. Whale classifications are calculated using earlier trades only.
8. D1 unique constraints prevent duplicate rows.
9. A response containing the documented maximum of 1,000 recent trades is recorded as a possible ingestion gap.
10. Interrupted runs older than two minutes are marked failed by the next ingestion run.

### Source labels

Displayed information identifies its origin:

- `DreamDex API`
- `DreamDex WebSocket`
- `Somnia on-chain read`
- `D1 history`
- `Calculated by DreamDex Market Data`

DreamDex-specific integration details are grounded in the local documentation snapshot. See [data provenance](docs/data-provenance.md).

## Analytics methodology

All source prices, quantities, costs, and configuration values are preserved as decimal strings. Final financial calculations use `decimal.js-light` instead of binary floating-point arithmetic.

### Market metrics

```text
midpoint       = (bestBid + bestAsk) / 2
absoluteSpread = bestAsk - bestBid
spreadBps      = absoluteSpread / midpoint * 10,000
imbalance      = (bidNotional - askNotional) / (bidNotional + askNotional)
```

Imbalance is unavailable when its denominator is zero.

### Trade-flow metrics

```text
VWAP = sum(trade cost) / sum(trade amount)
CVD  = buy aggressor cost - sell aggressor cost
```

- VWAP means volume-weighted average execution price.
- CVD means cumulative volume delta expressed in USDso cost.
- Trade side is the documented aggressor side. It is not wallet intent or wallet identity.
- Only executed trades contribute to trade flow. Resting order book changes do not count as completed buying or selling.

### Whale classifications

DreamDex does not define an official whale. DreamDex Market Data provides transparent analytical labels:

- `LARGE TRADE`: trade cost is at least the configured fixed threshold, default 10,000 USDso.
- `RELATIVE WHALE`: trade cost reaches the nearest-rank P99 of that market's earlier trades in the rolling previous 24-hour window.
- Relative classification requires at least 100 earlier observations by default.
- The current trade never changes its own comparison threshold.
- One trade can receive both labels.

See [methodology](docs/methodology.md) for complete formulas and report semantics.

## Technology stack

| Layer | Technology | Responsibility |
| --- | --- | --- |
| UI | React 19 and TypeScript | Five-page client application and local state. |
| Build | Vite 8 and Cloudflare Vite plugin | Client and Worker production builds. |
| Runtime | Cloudflare Workers | Static assets, GET API, scheduled jobs, and security headers. |
| Database | Cloudflare D1 | Markets, history, ingestion runs, settings, and reports. |
| Validation | Zod | Runtime validation for HTTP and WebSocket payloads. |
| Decimal math | decimal.js-light | Exact-decimal analytics and simulation. |
| On-chain reads | viem public client | Read-only Somnia contract calls. |
| Charts | lightweight-charts | Candlestick and volume visualization. |
| Unit and Worker tests | Vitest and Cloudflare Workers test pool | Analytics, schemas, D1, and API behavior. |
| Browser tests | Playwright | Critical desktop and mobile application flows. |

There is no router framework, ORM, UI component framework, wallet dependency, authentication provider, or analytics SDK.

## Repository structure

```text
DreamDex-Market-Data/
|-- src/
|   |-- client/          React pages, live transport, API client, and CSS
|   |-- worker/          Worker router, DreamDex client, D1 jobs, and Somnia reads
|   `-- shared/          Schemas, public types, decimal analytics, and CSV safety
|-- migrations/         Forward-only D1 SQL migrations
|-- tests/
|   |-- e2e/             Playwright browser tests
|   `-- *.test.ts        Analytics, schema, and Worker tests
|-- docs/
|   |-- architecture.md
|   |-- methodology.md
|   `-- data-provenance.md
|-- wrangler.jsonc       Worker, D1, runtime variables, assets, and Cron configuration
|-- vite.config.ts       Client and Worker build configuration
|-- vitest.config.ts     Cloudflare Workers test configuration
|-- playwright.config.ts Browser test configuration
`-- package.json         Dependencies and project commands
```

## Public API

All application endpoints are GET-only. Mutation methods return `405`. Successful responses use a versioned envelope:

```json
{
  "data": {},
  "meta": {
    "version": "v1",
    "source": "D1 history",
    "freshness": "fresh",
    "generatedAt": 0,
    "warnings": []
  }
}
```

Errors contain a safe application code and message without raw SQL, stack traces, Worker bindings, or upstream internal descriptions.

| Endpoint | Description |
| --- | --- |
| `GET /api/health` | Worker, D1, environment, ingestion, and freshness status. |
| `GET /api/markets` | Active markets with latest ticker, order book, and activity summary. |
| `GET /api/markets/:symbol/summary` | Market metadata, ticker, compact order book metrics, and trade flow. |
| `GET /api/markets/:symbol/trades` | Filtered and cursor-paginated historical public trades. |
| `GET /api/markets/:symbol/orderbook` | Current public order book plus calculated metrics. |
| `GET /api/markets/:symbol/ticker` | Current one-market ticker from DreamDex. |
| `GET /api/markets/:symbol/volume` | DreamDex market volume for a validated time window. |
| `GET /api/markets/:symbol/candles` | Validated DreamDex OHLCV candles. |
| `GET /api/markets/:symbol/onchain` | Read-only pool parameters and metadata discrepancy report. |
| `GET /api/whales` | Whale events, filters, aggregates, and methodology. |
| `GET /api/reports` | Daily and weekly report index. |
| `GET /api/reports/:id` | One generated report. |
| `GET /api/transparency` | Sources, formulas, configuration, provenance, and limitations. |
| `GET /api/export/trades.csv` | Filtered CSV trade export with a safe maximum row count. |
| `GET /api/export/report.json` | Downloadable report JSON. |

Live endpoints receive short cache lifetimes. Generated reports receive longer immutable cache headers.

## Database and scheduled jobs

### D1 tables

| Table | Purpose |
| --- | --- |
| `markets` | Discovered contracts, tokens, decimals, tick size, lot size, and current active state. |
| `trades` | Exact public trades, numeric projections, and persisted whale classification metadata. |
| `ticker_snapshots` | One exact ticker snapshot per market and ingestion minute. |
| `orderbook_metrics` | Compact spread, depth, imbalance, level count, freshness, and completeness metrics. |
| `reports` | Deterministic daily and weekly report payloads. |
| `ingestion_runs` | Scheduled-run status, counts, source progress, and safe error summaries. |
| `app_settings` | Non-secret methodology and threshold defaults. |

Timestamps are Unix milliseconds in UTC. Analytics rows are retained for 90 days. Market configuration needed for current reads is not removed by retention cleanup.

### Cron schedule

Cloudflare Cron Triggers run in UTC.

| Expression | Job |
| --- | --- |
| `* * * * *` | Discover markets and ingest public ticker, trade, and compact order book data. |
| `5 0 * * *` | Generate the previous UTC daily report and remove analytics older than 90 days. |
| `10 0 * * MON` | Generate the previous complete UTC weekly report. |

Every run and report uses deterministic identifiers and database uniqueness so retries do not create duplicates.

## Configuration

Runtime values are defined in `wrangler.jsonc`. Local examples are provided in `.env.example` and `.dev.vars.example`. No secret is required.

| Variable | Mainnet default | Purpose |
| --- | --- | --- |
| `APP_ENV` | `mainnet` | Environment identity stored with analytics rows. |
| `DREAMDEX_HTTP_BASE_URL` | `https://api.dreamdex.io` | DreamDex HTTP origin. The client appends documented `/v0` paths. |
| `DREAMDEX_WS_URL` | `wss://api.dreamdex.io/v0/ws/public` | Public browser WebSocket feed. |
| `SOMNIA_CHAIN_ID` | `5031` | Somnia mainnet chain ID. |
| `SOMNIA_RPC_URL` | `https://api.infra.mainnet.somnia.network/` | Read-only Somnia RPC. |
| `SOMNIA_EXPLORER_URL` | `https://explorer.somnia.network` | Contract explorer link base. |
| `WHALE_FIXED_THRESHOLD_USDSO` | `10000` | Fixed large-trade threshold. |
| `RELATIVE_WHALE_PERCENTILE` | `0.99` | Relative-whale percentile. |
| `RELATIVE_WHALE_MIN_SAMPLE` | `100` | Minimum earlier observations. |
| `DATA_RETENTION_DAYS` | `90` | Raw analytics retention. |
| `STALE_AFTER_SECONDS` | `120` | Source staleness threshold. |
| `REST_FALLBACK_INTERVAL_SECONDS` | `10` | Browser fallback polling interval. |

Shannon testnet alternatives are documented in the example environment files. Supported chain IDs are explicitly restricted to mainnet `5031` and Shannon `50312`. The stale value `50315` is not accepted.

## Local development

### Requirements

- Node.js 22.12 or newer.
- npm.
- A modern browser.
- A Cloudflare account only when using remote D1 or deploying.

The repository includes `.nvmrc` and a project-local Node 22 development dependency so npm scripts remain reproducible.

### Install and start

```powershell
npm install
Copy-Item .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Open `http://127.0.0.1:5173`.

The local database starts empty. Trigger one read-only live ingestion run while the development server is open:

```powershell
Invoke-WebRequest 'http://127.0.0.1:5173/cdn-cgi/handler/scheduled?cron=*+*+*+*+*&format=json'
```

Then inspect:

```text
http://127.0.0.1:5173/api/health
http://127.0.0.1:5173/api/markets
http://127.0.0.1:5173/api/transparency
```

The local scheduled test calls public DreamDex and Somnia sources. Automated tests do not.

## Testing and validation

```powershell
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run build
npm run db:migrate:local
npm run deploy -- --dry-run
```

The automated suite uses fixtures, isolated D1 storage, or browser request interception. CI does not require DreamDex, Somnia RPC, or Cloudflare network availability.

Tests cover:

- Exact decimal preservation and analytics.
- Spread, depth bands, imbalance, VWAP, CVD, and statistics.
- Fixed and rolling P99 whale classification.
- Four-market pages containing up to 1,000 trades each.
- Slippage simulation and insufficient liquidity.
- UTC report windows and CSV safety.
- External WebSocket schema rejection.
- D1 migrations and GET-only API behavior.
- Desktop and mobile navigation, focus, overflow, and forbidden wallet/trading controls.

## Cloudflare deployment

The current production deployment is available at [dreamdex-pulse.lrmn-dev.workers.dev](https://dreamdex-pulse.lrmn-dev.workers.dev).

### Existing project maintainer

The production D1 database ID is already configured in `wrangler.jsonc`.

```powershell
npm install
npx wrangler login
npm run db:migrate:remote
npm run lint
npm run typecheck
npm test
npm run build
npm run deploy
```

Only run `npm run db:migrate:remote` when new migration files need to be applied. Repeated migration execution is safe because Wrangler tracks applied migrations.

### New Cloudflare account or repository fork

Create a database owned by the new account:

```powershell
npx wrangler login
npx wrangler d1 create dreamdex-pulse-db
```

Replace `database_id` in `wrangler.jsonc` with the returned ID. Keep the binding name exactly `DB`, because the Worker reads `env.DB`. Do not enable remote D1 for ordinary local development.

Apply migrations and deploy:

```powershell
npm run db:migrate:remote
npm run deploy
```

### GitHub connected deployment

Import the repository from Cloudflare Workers and Pages, then use:

```text
Worker name: dreamdex-pulse
Production branch: main
Root directory: /
Build command: npm run build
Deploy command: npx wrangler deploy
```

The Cloudflare Worker name must match the `name` field in `wrangler.jsonc`. Remote D1 migrations are intentionally kept as an explicit maintainer step instead of running automatically on every Git push.

### Post-deployment checks

```text
https://YOUR-WORKER.workers.dev/api/health
https://YOUR-WORKER.workers.dev/api/markets
https://YOUR-WORKER.workers.dev/api/transparency
```

Confirm the `DB` binding and all three Cron Triggers in the Cloudflare dashboard. Cron changes can take several minutes to propagate.

## Security boundaries

- Public and read-only by design.
- No Connect Wallet control.
- No account registration or login.
- No SIWE, JWT, or authenticated DreamDex integration.
- No private key, seed phrase, bearer token, or signing material.
- No wallet client or transaction broadcasting.
- No order preparation, order submission, approval, deposit, withdrawal, vault, portfolio, or cancellation endpoint.
- No POST, PUT, PATCH, or DELETE application API.
- No privileged `trades:read_any` token.
- No maker or taker wallet address storage.
- No custom smart contract deployment.
- No server-side user settings or third-party analytics.
- Content Security Policy and other defensive response headers are applied by the Worker.

The DreamDex risk and audit section is displayed as a dated documentation snapshot. It must not be interpreted as a guarantee that an audit or protocol status remains current.

## Known limitations

- Public DreamDex data does not expose maker or taker wallet identities without privileged access. DreamDex Market Data does not request that access.
- Public recent-trade ingestion is bounded by the documented maximum response size. A maximum-size response is flagged as a possible gap.
- Initial deployment needs enough successful Cron cycles to populate historical analytics.
- Relative-whale classification remains unavailable until the configured minimum number of earlier trades exists.
- Volume-spike analytics remain unavailable until twelve complete previous five-minute buckets exist.
- Browser alerts and notifications only work while the application is open.
- WebSocket availability depends on browser network policy and DreamDex public feed availability.
- On-chain reads depend on the configured Somnia RPC.
- Generated daily and weekly reports can be partial when expected ingestion minutes are missing.
- This application is an analytics interface, not a trading terminal and not financial advice.

## Documentation

- [Architecture](docs/architecture.md)
- [Analytics methodology](docs/methodology.md)
- [Data provenance](docs/data-provenance.md)
- [DreamDex](https://dreamdex.io)
- [DreamDex documentation](https://docs.dreamdex.io)
- [Somnia Network](https://somnia.network)
- [Cloudflare Workers documentation](https://developers.cloudflare.com/workers/)


## Explore DreamDex

DreamDex Market Data is built for monitoring and research. To access the DreamDex product and its trading experience, visit:

### [Open DreamDex](https://dreamdex.io)
