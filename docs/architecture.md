# Architecture

## Runtime

DreamDex Market Data is one Cloudflare Workers application. The Worker serves static Vite assets, routes GET-only `/api/*` requests, binds D1 as `DB`, and exposes a `scheduled()` handler. There are no runtime secrets.

The browser establishes the documented public DreamDex WebSocket directly. It validates subscription confirmation and snapshots before applying updates. Failed WebSocket sessions fall back to bounded Worker-proxied REST polling and later attempt recovery.

The Worker uses only public DreamDex GET operations. `viem.createPublicClient()` performs the single supported on-chain read, `getPoolParams()`. There is no wallet client or write path.

## Data flow

1. The minute Cron discovers markets/currencies, then collects tickers, recent trades, and compact order-book metrics with concurrency limited to four.
2. Zod rejects malformed source payloads. Exact decimal strings remain authoritative.
3. D1 uniqueness constraints deduplicate markets, minute snapshots, trades, runs, and reports.
4. Daily and weekly UTC jobs calculate deterministic reports from retained history. Cleanup removes analytics older than the configured 90 days without deleting active market metadata.
5. Public API routes return versioned envelopes with source, freshness, warnings, and safe errors.

## Failure model

- Network and retryable server failures receive at most three short jittered attempts.
- Stable upstream error names are mapped to safe messages; upstream descriptions and stack traces remain private.
- Capped trade responses, stale timestamps, partial jobs, missing minutes, RPC failures, and metadata/on-chain mismatches are visible.
- Scheduled work is idempotent through deterministic identities plus database uniqueness.
