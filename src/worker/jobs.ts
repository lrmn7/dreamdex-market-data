import Decimal from 'decimal.js-light'
import { classifyWhaleSeries, orderBookMetrics, reportWindow, tradeFlow, type TradeValue } from '../shared/analytics'
import { currenciesSchema, marketsSchema, tradesSchema } from '../shared/schemas'
import { DreamDexClient, mapConcurrent } from './dreamdex'
import type { Env } from './types'

const minuteOf = (value: number) => Math.floor(value / 60_000) * 60_000
const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size))

export async function ingest(env: Env, scheduledTime = Date.now()) {
  const scheduledMinute = minuteOf(scheduledTime)
  const runId = `${env.APP_ENV}:${scheduledMinute}:minute`
  await env.DB.prepare(`UPDATE ingestion_runs SET status='failed',finished_at=?,error_name='execution_interrupted',error_summary='Previous Worker execution ended before completion' WHERE environment=? AND status='running' AND started_at<?`)
    .bind(Date.now(), env.APP_ENV, Date.now() - 120_000).run()
  const claimed = await env.DB.prepare(`INSERT OR IGNORE INTO ingestion_runs
    (run_id,environment,scheduled_timestamp,started_at,source_operation,status) VALUES (?,?,?,?,?,'running')`)
    .bind(runId, env.APP_ENV, scheduledMinute, Date.now(), 'minute').run()
  if (!claimed.meta.changes) return { runId, status: 'deduplicated' }

  const client = new DreamDexClient(env)
  let inserted = 0
  let deduplicated = 0
  let marketCount = 0
  let latestSourceTimestamp = 0
  const warnings: string[] = []
  try {
    const [{ markets }, currencies] = await Promise.all([
      client.get('/markets', marketsSchema),
      client.get('/currencies', currenciesSchema),
    ])
    marketCount = markets.length
    const now = Date.now()
    const marketStatements = [env.DB.prepare('UPDATE markets SET active=0 WHERE environment=?').bind(env.APP_ENV)]
    for (const market of markets) {
      marketStatements.push(env.DB.prepare(`INSERT INTO markets
        (environment,symbol,contract_address,base_address,quote_address,stop_registry_address,base_decimals,quote_decimals,tick_size,lot_size,min_quantity,metadata_json,source_timestamp,ingested_at,active)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
        ON CONFLICT(environment,symbol) DO UPDATE SET contract_address=excluded.contract_address,base_address=excluded.base_address,quote_address=excluded.quote_address,
        stop_registry_address=excluded.stop_registry_address,base_decimals=excluded.base_decimals,quote_decimals=excluded.quote_decimals,tick_size=excluded.tick_size,
        lot_size=excluded.lot_size,min_quantity=excluded.min_quantity,metadata_json=excluded.metadata_json,source_timestamp=excluded.source_timestamp,ingested_at=excluded.ingested_at,active=1`)
        .bind(env.APP_ENV, market.symbol, market.contract, market.base, market.quote, String(market.stopRegistry ?? '') || null, market.baseDecimals,
          market.quoteDecimals, market.tickSize, market.lotSize, market.minQuantity, JSON.stringify({ ...market, currencies }), now, now))
    }
    await env.DB.batch(marketStatements)

    const symbols = markets.map((x) => x.symbol)
    const [tickers, booksByChunk, tradeGroups] = await Promise.all([
      client.tickers(),
      Promise.all(chunks(symbols, 16).map((group) => client.orderBooks(group, 100))),
      mapConcurrent(symbols, 4, async (symbol) => {
        const latest = await env.DB.prepare('SELECT MAX(source_timestamp) AS timestamp FROM trades WHERE environment=? AND symbol=?').bind(env.APP_ENV, symbol).first<{ timestamp: number | null }>()
        const query = new URLSearchParams({ limit: '1000' })
        if (latest?.timestamp) query.set('since', String(Math.max(0, latest.timestamp - 60_000)))
        const result = await client.get(`/markets/${encodeURIComponent(symbol)}/trades`, tradesSchema, query)
        if (result.trades.length === 1000) warnings.push(`${symbol}: possible trade ingestion gap; public result reached 1000 rows`)
        return result.trades
      }),
    ])
    const books = booksByChunk.flat()
    const statements: D1PreparedStatement[] = []

    for (const ticker of tickers) {
      const timestamp = ticker.timestamp ?? now
      latestSourceTimestamp = Math.max(latestSourceTimestamp, timestamp)
      statements.push(env.DB.prepare(`INSERT OR IGNORE INTO ticker_snapshots
        (environment,symbol,source_timestamp,ingestion_minute,open,high,low,close,volume,open_num,high_num,low_num,close_num,volume_num,ingested_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(env.APP_ENV, ticker.symbol, timestamp, scheduledMinute,
        ticker.open ?? null, ticker.high ?? null, ticker.low ?? null, ticker.close ?? null, ticker.volume ?? null,
        ticker.open ? Number(ticker.open) : null, ticker.high ? Number(ticker.high) : null, ticker.low ? Number(ticker.low) : null,
        ticker.close ? Number(ticker.close) : null, ticker.volume ? Number(ticker.volume) : null, now))
    }

    for (const book of books) {
      const metric = orderBookMetrics(book.bids, book.asks)
      const band = (index: number, key: 'bidBase'|'askBase'|'bidNotional'|'askNotional'|'imbalance') => metric.bands?.[index]?.[key] ?? null
      latestSourceTimestamp = Math.max(latestSourceTimestamp, book.timestamp)
      statements.push(env.DB.prepare(`INSERT OR IGNORE INTO orderbook_metrics
        (environment,symbol,source_timestamp,ingestion_minute,best_bid,best_ask,midpoint,absolute_spread,spread_bps,
        bid_base_005,ask_base_005,bid_notional_005,ask_notional_005,imbalance_005,bid_base_01,ask_base_01,bid_notional_01,ask_notional_01,imbalance_01,
        bid_base_02,ask_base_02,bid_notional_02,ask_notional_02,imbalance_02,bid_level_count,ask_level_count,requested_depth,freshness,completeness,ingested_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(env.APP_ENV, book.symbol, book.timestamp, scheduledMinute,
        metric.bestBid, metric.bestAsk, metric.spread?.midpoint ?? null, metric.spread?.absoluteSpread ?? null, metric.spread?.spreadBps ?? null,
        band(0,'bidBase'),band(0,'askBase'),band(0,'bidNotional'),band(0,'askNotional'),band(0,'imbalance'),
        band(1,'bidBase'),band(1,'askBase'),band(1,'bidNotional'),band(1,'askNotional'),band(1,'imbalance'),
        band(2,'bidBase'),band(2,'askBase'),band(2,'bidNotional'),band(2,'askNotional'),band(2,'imbalance'),
        book.bids.length, book.asks.length, 100, now - book.timestamp > Number(env.STALE_AFTER_SECONDS) * 1000 ? 'stale' : 'fresh',
        book.bids.length === 100 || book.asks.length === 100 ? 'depth_capped' : 'complete', now))
    }

    for (let groupIndex = 0; groupIndex < tradeGroups.length; groupIndex++) {
      const symbol = symbols[groupIndex]
      const incoming = [...tradeGroups[groupIndex]].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
      if (!incoming.length) continue
      const earliest = incoming[0].timestamp
      const previous = await env.DB.prepare(`SELECT cost,source_timestamp,trade_id FROM trades WHERE environment=? AND symbol=? AND source_timestamp>=? AND source_timestamp<? ORDER BY source_timestamp,trade_id`)
        .bind(env.APP_ENV, symbol, earliest - 86_400_000, earliest).all<{ cost: string; source_timestamp: number; trade_id: string }>()
      const classifications = classifyWhaleSeries(
        incoming.map((trade) => ({ cost: trade.cost, timestamp: trade.timestamp, id: trade.id })),
        previous.results.map((x) => ({ cost: x.cost, timestamp: x.source_timestamp, id: x.trade_id })),
        env.WHALE_FIXED_THRESHOLD_USDSO,
        Number(env.RELATIVE_WHALE_PERCENTILE),
        Number(env.RELATIVE_WHALE_MIN_SAMPLE),
      )
      for (let index = 0; index < incoming.length; index++) {
        const trade = incoming[index]
        const whale = classifications[index]
        statements.push(env.DB.prepare(`INSERT OR IGNORE INTO trades
          (environment,symbol,trade_id,source_timestamp,side,price,amount,cost,price_num,amount_num,cost_num,fixed_whale,relative_whale,relative_threshold,relative_sample_count,ingested_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(env.APP_ENV, symbol, trade.id, trade.timestamp, trade.side, trade.price, trade.amount, trade.cost,
          Number(trade.price), Number(trade.amount), Number(trade.cost), whale.fixed ? 1 : 0, whale.relative ? 1 : 0, whale.relativeThreshold, whale.relativeSampleCount, now))
        latestSourceTimestamp = Math.max(latestSourceTimestamp, trade.timestamp)
      }
    }
    for (const group of chunks(statements, 80)) {
      const results = await env.DB.batch(group)
      inserted += results.reduce((sum, result) => sum + (result.meta.changes ?? 0), 0)
      deduplicated += results.filter((result) => !result.meta.changes).length
    }
    const status = warnings.length ? 'gap' : 'success'
    await finishRun(env, runId, status, marketCount, inserted, deduplicated, warnings[0], latestSourceTimestamp)
    return { runId, status, marketCount, inserted, deduplicated, warnings }
  } catch (error) {
    await finishRun(env, runId, 'failed', marketCount, inserted, deduplicated, error instanceof Error ? error.message : 'Unknown ingestion failure', latestSourceTimestamp)
    throw error
  }
}

async function finishRun(env: Env, runId: string, status: string, marketCount: number, inserted: number, deduplicated: number, error?: string, latest?: number) {
  await env.DB.prepare(`UPDATE ingestion_runs SET finished_at=?,status=?,market_count=?,inserted_count=?,deduplicated_count=?,error_name=?,error_summary=?,latest_source_timestamp=? WHERE run_id=?`)
    .bind(Date.now(), status, marketCount, inserted, deduplicated, error ? status : null, error?.slice(0, 300) ?? null, latest || null, runId).run()
}

export async function generateReport(env: Env, type: 'daily'|'weekly', now = Date.now()) {
  const window = reportWindow(type, now)
  const reportId = `${env.APP_ENV}:${type}:${window.start}:${window.end}`
  const markets = await env.DB.prepare('SELECT symbol FROM markets WHERE environment=? AND active=1 ORDER BY symbol').bind(env.APP_ENV).all<{ symbol: string }>()
  const perMarket = []
  let completedMinutes = 0
  for (const { symbol } of markets.results) {
    const trades = await env.DB.prepare(`SELECT trade_id AS id,price,amount,cost,side,source_timestamp AS timestamp,fixed_whale,relative_whale FROM trades WHERE environment=? AND symbol=? AND source_timestamp>=? AND source_timestamp<? ORDER BY source_timestamp`)
      .bind(env.APP_ENV, symbol, window.start, window.end).all<TradeValue & { fixed_whale: number; relative_whale: number }>()
    const ticker = await env.DB.prepare(`SELECT open,high,low,close,volume FROM ticker_snapshots WHERE environment=? AND symbol=? AND source_timestamp>=? AND source_timestamp<? ORDER BY source_timestamp`).bind(env.APP_ENV, symbol, window.start, window.end).all<{open:string|null;high:string|null;low:string|null;close:string|null;volume:string|null}>()
    const metrics = await env.DB.prepare(`SELECT spread_bps,bid_notional_01,ask_notional_01,imbalance_01,ingestion_minute FROM orderbook_metrics WHERE environment=? AND symbol=? AND source_timestamp>=? AND source_timestamp<?`).bind(env.APP_ENV, symbol, window.start, window.end).all<any>()
    completedMinutes += new Set(metrics.results.map((x) => x.ingestion_minute)).size
    const decimalStats = (values: (string|null)[]) => {
      const valid = values.filter(Boolean).map((x) => new Decimal(x!)).sort((a,b) => a.cmp(b))
      if (!valid.length) return null
      const sum = valid.reduce((a,b) => a.plus(b), new Decimal(0))
      return { average: sum.div(valid.length).toFixed(), median: valid[Math.floor((valid.length - 1) / 2)].toFixed(), max: valid.at(-1)!.toFixed() }
    }
    perMarket.push({
      symbol,
      prices: ticker.results.length ? { opening: ticker.results[0].open, closing: ticker.results.at(-1)!.close, high: decimalStats(ticker.results.map(x=>x.high))?.max ?? null, low: ticker.results.map(x=>x.low).filter(Boolean).sort((a,b)=>new Decimal(a!).cmp(b!))[0] ?? null } : null,
      flow: tradeFlow(trades.results),
      whales: { fixed: trades.results.filter(x=>x.fixed_whale).length, relative: trades.results.filter(x=>x.relative_whale).length, largest: [...trades.results].sort((a,b)=>new Decimal(b.cost).cmp(a.cost)).slice(0,10) },
      spreadBps: decimalStats(metrics.results.map(x=>x.spread_bps)),
      depth1Percent: { bid: decimalStats(metrics.results.map(x=>x.bid_notional_01)), ask: decimalStats(metrics.results.map(x=>x.ask_notional_01)), imbalance: decimalStats(metrics.results.map(x=>x.imbalance_01)) },
    })
  }
  const expectedMinutes = ((window.end - window.start) / 60_000) * markets.results.length
  const warnings = completedMinutes < expectedMinutes ? [`${expectedMinutes - completedMinutes} expected market-minutes are missing`] : []
  const payload = { type, window, generatedAt: Date.now(), source: ['DreamDex API','Calculated by DreamDex Market Data'], markets: perMarket, coverage: { expectedMinutes, completedMinutes, gaps: expectedMinutes - completedMinutes } }
  await env.DB.prepare(`INSERT INTO reports (report_id,environment,type,window_start,window_end,generated_at,methodology_version,payload_json,completeness,warnings_json)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(environment,type,window_start,window_end) DO UPDATE SET generated_at=excluded.generated_at,payload_json=excluded.payload_json,completeness=excluded.completeness,warnings_json=excluded.warnings_json`)
    .bind(reportId, env.APP_ENV, type, window.start, window.end, Date.now(), '1.0.0', JSON.stringify(payload), warnings.length ? 'partial' : 'complete', JSON.stringify(warnings)).run()
  return payload
}

export async function cleanup(env: Env, now = Date.now()) {
  const cutoff = now - Number(env.DATA_RETENTION_DAYS) * 86_400_000
  return env.DB.batch([
    env.DB.prepare('DELETE FROM trades WHERE environment=? AND source_timestamp<?').bind(env.APP_ENV, cutoff),
    env.DB.prepare('DELETE FROM ticker_snapshots WHERE environment=? AND source_timestamp<?').bind(env.APP_ENV, cutoff),
    env.DB.prepare('DELETE FROM orderbook_metrics WHERE environment=? AND source_timestamp<?').bind(env.APP_ENV, cutoff),
    env.DB.prepare('DELETE FROM ingestion_runs WHERE environment=? AND scheduled_timestamp<?').bind(env.APP_ENV, cutoff),
  ])
}
