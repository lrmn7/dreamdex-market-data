/// <reference types="@cloudflare/vitest-pool-workers/types" />

declare module '*.css'

declare namespace Cloudflare {
  interface Env {
    DB: D1Database
    ASSETS: Fetcher
    TEST_MIGRATIONS: import('cloudflare:test').D1Migration[]
    APP_ENV: string
    DREAMDEX_HTTP_BASE_URL: string
    DREAMDEX_WS_URL: string
    SOMNIA_CHAIN_ID: string
    SOMNIA_RPC_URL: string
    SOMNIA_EXPLORER_URL: string
    WHALE_FIXED_THRESHOLD_USDSO: string
    RELATIVE_WHALE_PERCENTILE: string
    RELATIVE_WHALE_MIN_SAMPLE: string
    DATA_RETENTION_DAYS: string
    STALE_AFTER_SECONDS: string
    REST_FALLBACK_INTERVAL_SECONDS: string
  }
}
