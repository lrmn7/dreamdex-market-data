PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS markets (
  environment TEXT NOT NULL,
  symbol TEXT NOT NULL,
  contract_address TEXT NOT NULL,
  base_address TEXT NOT NULL,
  quote_address TEXT NOT NULL,
  stop_registry_address TEXT,
  base_decimals INTEGER NOT NULL,
  quote_decimals INTEGER NOT NULL,
  tick_size TEXT NOT NULL,
  lot_size TEXT NOT NULL,
  min_quantity TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  source_timestamp INTEGER,
  ingested_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  PRIMARY KEY (environment, symbol)
);

CREATE TABLE IF NOT EXISTS trades (
  environment TEXT NOT NULL,
  symbol TEXT NOT NULL,
  trade_id TEXT NOT NULL,
  source_timestamp INTEGER NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy','sell')),
  price TEXT NOT NULL,
  amount TEXT NOT NULL,
  cost TEXT NOT NULL,
  price_num REAL NOT NULL,
  amount_num REAL NOT NULL,
  cost_num REAL NOT NULL,
  fixed_whale INTEGER NOT NULL DEFAULT 0 CHECK (fixed_whale IN (0,1)),
  relative_whale INTEGER NOT NULL DEFAULT 0 CHECK (relative_whale IN (0,1)),
  relative_threshold TEXT,
  relative_sample_count INTEGER NOT NULL DEFAULT 0,
  ingested_at INTEGER NOT NULL,
  PRIMARY KEY (environment, symbol, trade_id),
  FOREIGN KEY (environment, symbol) REFERENCES markets(environment, symbol)
);
CREATE INDEX IF NOT EXISTS idx_trades_time ON trades(environment, symbol, source_timestamp DESC, trade_id DESC);
CREATE INDEX IF NOT EXISTS idx_trades_whales ON trades(environment, fixed_whale, relative_whale, source_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_trades_cost ON trades(environment, cost_num DESC);

CREATE TABLE IF NOT EXISTS ticker_snapshots (
  environment TEXT NOT NULL,
  symbol TEXT NOT NULL,
  source_timestamp INTEGER NOT NULL,
  ingestion_minute INTEGER NOT NULL,
  open TEXT, high TEXT, low TEXT, close TEXT, volume TEXT,
  open_num REAL, high_num REAL, low_num REAL, close_num REAL, volume_num REAL,
  ingested_at INTEGER NOT NULL,
  PRIMARY KEY (environment, symbol, ingestion_minute),
  FOREIGN KEY (environment, symbol) REFERENCES markets(environment, symbol)
);
CREATE INDEX IF NOT EXISTS idx_tickers_time ON ticker_snapshots(environment, symbol, source_timestamp DESC);

CREATE TABLE IF NOT EXISTS orderbook_metrics (
  environment TEXT NOT NULL,
  symbol TEXT NOT NULL,
  source_timestamp INTEGER NOT NULL,
  ingestion_minute INTEGER NOT NULL,
  best_bid TEXT, best_ask TEXT, midpoint TEXT, absolute_spread TEXT, spread_bps TEXT,
  bid_base_005 TEXT, ask_base_005 TEXT, bid_notional_005 TEXT, ask_notional_005 TEXT, imbalance_005 TEXT,
  bid_base_01 TEXT, ask_base_01 TEXT, bid_notional_01 TEXT, ask_notional_01 TEXT, imbalance_01 TEXT,
  bid_base_02 TEXT, ask_base_02 TEXT, bid_notional_02 TEXT, ask_notional_02 TEXT, imbalance_02 TEXT,
  bid_level_count INTEGER NOT NULL, ask_level_count INTEGER NOT NULL, requested_depth INTEGER NOT NULL,
  freshness TEXT NOT NULL, completeness TEXT NOT NULL, ingested_at INTEGER NOT NULL,
  PRIMARY KEY (environment, symbol, ingestion_minute),
  FOREIGN KEY (environment, symbol) REFERENCES markets(environment, symbol)
);
CREATE INDEX IF NOT EXISTS idx_orderbook_time ON orderbook_metrics(environment, symbol, source_timestamp DESC);

CREATE TABLE IF NOT EXISTS reports (
  report_id TEXT PRIMARY KEY,
  environment TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('daily','weekly')),
  window_start INTEGER NOT NULL,
  window_end INTEGER NOT NULL,
  generated_at INTEGER NOT NULL,
  methodology_version TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  completeness TEXT NOT NULL,
  warnings_json TEXT NOT NULL,
  UNIQUE(environment, type, window_start, window_end)
);

CREATE TABLE IF NOT EXISTS ingestion_runs (
  run_id TEXT PRIMARY KEY,
  environment TEXT NOT NULL,
  scheduled_timestamp INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  source_operation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','success','partial','gap','failed')),
  market_count INTEGER NOT NULL DEFAULT 0,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  deduplicated_count INTEGER NOT NULL DEFAULT 0,
  error_name TEXT,
  error_summary TEXT,
  latest_source_timestamp INTEGER,
  UNIQUE(environment, scheduled_timestamp, source_operation)
);
CREATE INDEX IF NOT EXISTS idx_runs_latest ON ingestion_runs(environment, started_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO app_settings VALUES ('methodology_version','1.0.0',unixepoch('now') * 1000);
INSERT OR IGNORE INTO app_settings VALUES ('whale_fixed_threshold_usdso','10000',unixepoch('now') * 1000);
INSERT OR IGNORE INTO app_settings VALUES ('relative_whale_percentile','0.99',unixepoch('now') * 1000);
