import { z } from 'zod'
import { orderBookMetrics, topMover, tradeFlow } from '../shared/analytics'
import { toCsv } from '../shared/csv'
import { candlesSchema, marketSchema, tickersSchema, volumeSchema, type Envelope, type Freshness, type Market, type Source, type Ticker, type Trade } from '../shared/schemas'
import { DreamDexClient, UpstreamError } from './dreamdex'
import { readPoolParams } from './onchain'
import type { Env } from './types'

const securityHeaders = (env: Env) => ({
  'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ${env.DREAMDEX_HTTP_BASE_URL} ${env.DREAMDEX_WS_URL}; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
  'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
})

function envelope<T>(data: T, source: Source | Source[], freshness: Freshness = 'fresh', warnings: string[] = []): Envelope<T> {
  return { data, meta: { version: 'v1', source, freshness, generatedAt: Date.now(), warnings } }
}

function json(env: Env, value: unknown, status = 200, cache = 'no-store') {
  return Response.json(value, { status, headers: { ...securityHeaders(env), 'cache-control': cache } })
}

function fail(env: Env, status: number, code: string, message: string, details?: unknown) {
  const body: Envelope<never> = { data: null, meta: { version: 'v1', source: 'Calculated by DreamDex Market Data', freshness: 'unavailable', generatedAt: Date.now(), warnings: [] }, error: { code, message, ...(details === undefined ? {} : { details }) } }
  return json(env, body, status)
}

function marketFromRow(row: any): Market {
  return marketSchema.parse({ symbol: row.symbol, contract: row.contract_address, base: row.base_address, quote: row.quote_address, baseDecimals: row.base_decimals, quoteDecimals: row.quote_decimals, tickSize: row.tick_size, lotSize: row.lot_size, minQuantity: row.min_quantity, stopRegistry: row.stop_registry_address })
}

async function knownMarket(env: Env, symbol: string) {
  const row = await env.DB.prepare('SELECT * FROM markets WHERE environment=? AND symbol=? AND active=1').bind(env.APP_ENV, symbol).first()
  return row ? marketFromRow(row) : null
}

const tradeQuerySchema = z.object({
  since: z.coerce.number().int().nonnegative().optional(), until: z.coerce.number().int().positive().optional(),
  side: z.enum(['buy','sell']).optional(), minCost: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  whale: z.enum(['fixed','relative','either']).optional(), limit: z.coerce.number().int().min(1).max(500).default(100), cursor: z.string().max(1000).optional(),
})

function decodeCursor(value?: string) {
  if (!value) return null
  try {
    const parsed = z.object({ v: z.literal(1), timestamp: z.number().int(), id: z.string() }).parse(JSON.parse(atob(value)))
    return parsed
  } catch { throw new Error('invalid_cursor') }
}
const encodeCursor = (timestamp: number, id: string) => btoa(JSON.stringify({ v: 1, timestamp, id }))

async function listTrades(env: Env, symbol: string, url: URL, maxLimit?: number) {
  const parsed = tradeQuerySchema.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) throw new Error('invalid_filters')
  const input = parsed.data
  const cursor = decodeCursor(input.cursor)
  const where = ['environment=?', 'symbol=?']
  const values: unknown[] = [env.APP_ENV, symbol]
  if (input.since !== undefined) { where.push('source_timestamp>=?'); values.push(input.since) }
  if (input.until !== undefined) { where.push('source_timestamp<?'); values.push(input.until) }
  if (input.side) { where.push('side=?'); values.push(input.side) }
  if (input.minCost) { where.push('cost_num>=?'); values.push(Number(input.minCost)) }
  if (input.whale === 'fixed') where.push('fixed_whale=1')
  if (input.whale === 'relative') where.push('relative_whale=1')
  if (input.whale === 'either') where.push('(fixed_whale=1 OR relative_whale=1)')
  if (cursor) { where.push('(source_timestamp<? OR (source_timestamp=? AND trade_id<?))'); values.push(cursor.timestamp, cursor.timestamp, cursor.id) }
  const limit = maxLimit ?? input.limit
  const result = await env.DB.prepare(`SELECT trade_id AS id,source_timestamp AS timestamp,side,price,amount,cost,fixed_whale AS fixedWhale,relative_whale AS relativeWhale,relative_threshold AS relativeThreshold,relative_sample_count AS relativeSampleCount FROM trades WHERE ${where.join(' AND ')} ORDER BY source_timestamp DESC,trade_id DESC LIMIT ?`)
    .bind(...values, limit + 1).all<any>()
  const rows = result.results.slice(0, limit)
  return { rows, nextCursor: result.results.length > limit && rows.length ? encodeCursor(rows.at(-1).timestamp, rows.at(-1).id) : null, input }
}

export async function handleApi(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') return fail(env, 405, 'method_not_allowed', 'Only GET requests are supported.')
  const url = new URL(request.url)
  const path = url.pathname
  try {
    if (path === '/api/health') {
      const [db, run] = await Promise.all([
        env.DB.prepare('SELECT 1 AS ok').first<{ok:number}>(),
        env.DB.prepare('SELECT * FROM ingestion_runs WHERE environment=? ORDER BY started_at DESC LIMIT 1').bind(env.APP_ENV).first<any>(),
      ])
      const age = run?.latest_source_timestamp ? Date.now() - run.latest_source_timestamp : Infinity
      const freshness: Freshness = !run ? 'unavailable' : age > Number(env.STALE_AFTER_SECONDS) * 1000 ? 'stale' : run.status === 'success' ? 'fresh' : 'partial'
      return json(env, envelope({ status: db?.ok ? 'ok' : 'degraded', database: db?.ok ? 'ok' : 'failed', environment: env.APP_ENV, latestIngestion: run, currentUtc: Date.now() }, 'D1 history', freshness), 200, 'public, max-age=10')
    }

    if (path === '/api/markets') {
      const markets = await env.DB.prepare('SELECT * FROM markets WHERE environment=? AND active=1 ORDER BY symbol').bind(env.APP_ENV).all<any>()
      const rows = await Promise.all(markets.results.map(async (row) => {
        const [ticker, book, trades] = await Promise.all([
          env.DB.prepare('SELECT * FROM ticker_snapshots WHERE environment=? AND symbol=? ORDER BY source_timestamp DESC LIMIT 1').bind(env.APP_ENV,row.symbol).first<any>(),
          env.DB.prepare('SELECT * FROM orderbook_metrics WHERE environment=? AND symbol=? ORDER BY source_timestamp DESC LIMIT 1').bind(env.APP_ENV,row.symbol).first<any>(),
          env.DB.prepare('SELECT COUNT(*) count,SUM(CASE WHEN fixed_whale=1 OR relative_whale=1 THEN 1 ELSE 0 END) whales FROM trades WHERE environment=? AND symbol=? AND source_timestamp>=?').bind(env.APP_ENV,row.symbol,Date.now()-86_400_000).first<any>(),
        ])
        return { ...marketFromRow(row), ticker: ticker ? { open:ticker.open,high:ticker.high,low:ticker.low,close:ticker.close,volume:ticker.volume,movement:topMover(ticker.open,ticker.close),timestamp:ticker.source_timestamp } : null, orderbook: book ? { bestBid:book.best_bid,bestAsk:book.best_ask,spreadBps:book.spread_bps,depthBid1:book.bid_notional_01,depthAsk1:book.ask_notional_01,timestamp:book.source_timestamp } : null, activity: { trades:Number(trades?.count ?? 0), whales:Number(trades?.whales ?? 0) } }
      }))
      return json(env, envelope(rows, ['D1 history','Calculated by DreamDex Market Data'], rows.length ? 'fresh' : 'unavailable'), 200, 'public, max-age=20')
    }

    const match = path.match(/^\/api\/markets\/([^/]+)\/(summary|trades|orderbook|ticker|volume|candles|onchain)$/)
    if (match) {
      const symbol = decodeURIComponent(match[1])
      const action = match[2]
      const market = await knownMarket(env, symbol)
      if (!market) return fail(env, 404, 'unknown_symbol', 'The requested market is not active or known.')
      if (action === 'trades') {
        const result = await listTrades(env, symbol, url)
        return json(env, envelope({ trades: result.rows, nextCursor: result.nextCursor }, 'D1 history', result.rows.length ? 'fresh' : 'unavailable'), 200, 'public, max-age=5')
      }
      if (action === 'summary') {
        const [ticker, book, trades] = await Promise.all([
          env.DB.prepare('SELECT * FROM ticker_snapshots WHERE environment=? AND symbol=? ORDER BY source_timestamp DESC LIMIT 1').bind(env.APP_ENV,symbol).first<any>(),
          env.DB.prepare('SELECT * FROM orderbook_metrics WHERE environment=? AND symbol=? ORDER BY source_timestamp DESC LIMIT 1').bind(env.APP_ENV,symbol).first<any>(),
          env.DB.prepare('SELECT trade_id AS id,price,amount,cost,side,source_timestamp AS timestamp FROM trades WHERE environment=? AND symbol=? AND source_timestamp>=? ORDER BY source_timestamp DESC LIMIT 1000').bind(env.APP_ENV,symbol,Date.now()-86_400_000).all<Trade>(),
        ])
        const newest = Math.max(ticker?.source_timestamp ?? 0, book?.source_timestamp ?? 0, trades.results[0]?.timestamp ?? 0)
        const freshness: Freshness = !newest ? 'unavailable' : Date.now()-newest > Number(env.STALE_AFTER_SECONDS)*1000 ? 'stale' : 'fresh'
        return json(env, envelope({ market, ticker, orderbook: book, flow: tradeFlow(trades.results) }, ['D1 history','Calculated by DreamDex Market Data'], freshness), 200, 'public, max-age=10')
      }
      if (action === 'orderbook') {
        const book = (await new DreamDexClient(env).orderBooks([symbol], Math.min(1000, Math.max(1, Number(url.searchParams.get('depth') ?? 100)))))[0]
        if (!book) return fail(env, 502, 'missing_orderbook', 'DreamDex did not return this market order book.')
        return json(env, envelope({ ...book, metrics: orderBookMetrics(book.bids,book.asks) }, ['DreamDex API','Calculated by DreamDex Market Data'], Date.now()-book.timestamp > Number(env.STALE_AFTER_SECONDS)*1000 ? 'stale':'live'), 200, 'public, max-age=2')
      }
      if (action === 'candles') {
        const interval = z.enum(['1m','5m','15m','1h','4h','1d']).safeParse(url.searchParams.get('interval') ?? '1m')
        const limit = z.coerce.number().int().min(1).max(1000).safeParse(url.searchParams.get('limit') ?? 300)
        if (!interval.success || !limit.success) return fail(env,400,'invalid_candle_query','Candle interval or limit is invalid.')
        const query = new URLSearchParams({ interval: interval.data, limit: String(limit.data) })
        if (url.searchParams.has('endTime')) query.set('endTime', url.searchParams.get('endTime')!)
        const result = await new DreamDexClient(env).get(`/markets/${encodeURIComponent(symbol)}/candles`, candlesSchema, query)
        return json(env,envelope(result,'DreamDex API',result.candles.length?'fresh':'unavailable'),200,'public, max-age=5')
      }
      if (action === 'ticker') {
        const result = await new DreamDexClient(env).get<{symbols:Ticker[]}|{tickers:Ticker[]}>(`/markets/${encodeURIComponent(symbol)}/tickers`, tickersSchema)
        const tickers = 'symbols' in result ? result.symbols : result.tickers
        return json(env,envelope(tickers[0] ?? null,'DreamDex API',tickers.length?'live':'unavailable'),200,'public, max-age=2')
      }
      if (action === 'volume') {
        const bounds = z.object({ since:z.coerce.number().int().nonnegative().optional(),until:z.coerce.number().int().positive().optional() }).safeParse(Object.fromEntries(url.searchParams))
        if(!bounds.success || (bounds.data.since&&bounds.data.until&&bounds.data.until-bounds.data.since>40*86_400_000))return fail(env,400,'invalid_volume_window','Volume windows must be valid and no longer than 40 days.')
        if(bounds.data.until&&bounds.data.until>Date.now()-1_800_000)return fail(env,400,'invalid_volume_window','Volume window end must be at least 30 minutes in the past.')
        const query=new URLSearchParams();if(bounds.data.since!==undefined)query.set('since',String(bounds.data.since));if(bounds.data.until!==undefined)query.set('until',String(bounds.data.until))
        const result=await new DreamDexClient(env).get(`/markets/${encodeURIComponent(symbol)}/volume`,volumeSchema,query)
        return json(env,envelope(result,'DreamDex API','fresh'),200,'public, max-age=60')
      }
      if (action === 'onchain') {
        const cache = (caches as unknown as { default: Cache }).default
        const cacheKey = new Request(`${url.origin}${path}?chain=${env.SOMNIA_CHAIN_ID}`)
        const hit = await cache.match(cacheKey)
        if (hit) return hit
        const response = json(env, envelope(await readPoolParams(env, market), 'Somnia on-chain read'), 200, 'public, max-age=30')
        await cache.put(cacheKey, response.clone())
        return response
      }
    }

    if (path === '/api/whales') {
      const symbols = url.searchParams.get('symbol')
      const queryUrl = new URL(url)
      if (!queryUrl.searchParams.has('whale')) queryUrl.searchParams.set('whale','either')
      const parsed = tradeQuerySchema.safeParse(Object.fromEntries(queryUrl.searchParams))
      if (!parsed.success) return fail(env,400,'invalid_filters','Whale filters are invalid.')
      const where=['environment=?','(fixed_whale=1 OR relative_whale=1)']; const values:unknown[]=[env.APP_ENV]
      if(symbols){ if(!await knownMarket(env,symbols)) return fail(env,404,'unknown_symbol','The requested market is not active or known.'); where.push('symbol=?');values.push(symbols) }
      if(parsed.data.side){where.push('side=?');values.push(parsed.data.side)}
      if(parsed.data.since){where.push('source_timestamp>=?');values.push(parsed.data.since)}
      if(parsed.data.minCost){where.push('cost_num>=?');values.push(Number(parsed.data.minCost))}
      if(parsed.data.whale==='fixed') where.push('fixed_whale=1')
      if(parsed.data.whale==='relative') where.push('relative_whale=1')
      const rows=await env.DB.prepare(`SELECT symbol,trade_id AS id,source_timestamp AS timestamp,side,price,amount,cost,fixed_whale AS fixedWhale,relative_whale AS relativeWhale,relative_threshold AS relativeThreshold,relative_sample_count AS relativeSampleCount FROM trades WHERE ${where.join(' AND ')} ORDER BY source_timestamp DESC LIMIT ?`).bind(...values,parsed.data.limit).all<any>()
      const flow=tradeFlow(rows.results)
      return json(env,envelope({events:rows.results,aggregates:flow,methodology:{fixedThreshold:env.WHALE_FIXED_THRESHOLD_USDSO,relativePercentile:env.RELATIVE_WHALE_PERCENTILE,minimumSample:Number(env.RELATIVE_WHALE_MIN_SAMPLE),walletIdentitiesAvailable:false}},['D1 history','Calculated by DreamDex Market Data'],rows.results.length?'fresh':'unavailable'),200,'public, max-age=5')
    }

    if (path === '/api/reports') {
      const rows=await env.DB.prepare('SELECT report_id AS id,type,window_start AS windowStart,window_end AS windowEnd,generated_at AS generatedAt,completeness,warnings_json AS warnings FROM reports WHERE environment=? ORDER BY window_end DESC LIMIT 100').bind(env.APP_ENV).all<any>()
      return json(env,envelope(rows.results.map(x=>({...x,warnings:JSON.parse(x.warnings)})),'D1 history',rows.results.length?'fresh':'unavailable'),200,'public, max-age=60')
    }
    const reportMatch=path.match(/^\/api\/reports\/(.+)$/)
    if(reportMatch){
      const row=await env.DB.prepare('SELECT * FROM reports WHERE environment=? AND report_id=?').bind(env.APP_ENV,decodeURIComponent(reportMatch[1])).first<any>()
      if(!row)return fail(env,404,'report_not_found','The requested report was not found.')
      return json(env,envelope(JSON.parse(row.payload_json),['D1 history','Calculated by DreamDex Market Data'],row.completeness==='complete'?'fresh':'partial',JSON.parse(row.warnings_json)),200,'public, max-age=86400, immutable')
    }

    if(path==='/api/transparency'){
      const run=await env.DB.prepare('SELECT * FROM ingestion_runs WHERE environment=? ORDER BY started_at DESC LIMIT 1').bind(env.APP_ENV).first<any>()
      return json(env,envelope({
        independent:true,affiliatedWithDreamDex:false,readOnly:true,environment:env.APP_ENV,
        network:{chainId:Number(env.SOMNIA_CHAIN_ID),rpcUrl:env.SOMNIA_RPC_URL,explorerUrl:env.SOMNIA_EXPLORER_URL,verifiedAt:'2026-07-02'},
        sources:{http:env.DREAMDEX_HTTP_BASE_URL,websocket:env.DREAMDEX_WS_URL},latestIngestion:run,
        restFallbackIntervalSeconds:Number(env.REST_FALLBACK_INTERVAL_SECONDS),
        methodology:{midpoint:'(bestBid + bestAsk) / 2',spreadBps:'(bestAsk - bestBid) / midpoint × 10,000',vwap:'sum(cost) / sum(amount)',cvd:'buy aggressor cost - sell aggressor cost',fixedWhale:`cost >= ${env.WHALE_FIXED_THRESHOLD_USDSO} USDso`,relativeWhale:`nearest-rank P${Number(env.RELATIVE_WHALE_PERCENTILE)*100} of previous rolling 24h; minimum ${env.RELATIVE_WHALE_MIN_SAMPLE} earlier trades`},
        limitations:['Public data does not expose maker/taker wallet identities.','Recent-trade ingestion may have gaps when a response reaches 1,000 rows.','Browser alerts run only while this application is open.'],
        provenance:['references/raw-pages/19-error-handling.md','references/raw-pages/21-market-data.md','references/raw-pages/22-http-trading.md','references/raw-pages/14-contract-specifications.md','references/raw-pages/15-functions.md#getPoolParams','references/raw-pages/28-websocket-real-time-feed.md','references/raw-pages/29-websocket-operations.md','references/raw-pages/30-websocket-errors.md','references/raw-pages/31-risks.md','references/raw-pages/32-audits.md'],
        riskSnapshot:{verifiedAt:'2026-07-02',warning:'Smart-contract, blockchain, upgrade, liquidity, price, and parameter-change risks remain. Audit status is time-sensitive.',audit:'DreamDex documentation reports a completed Hacken spot-protocol audit in April 2026 and a separate USDso Sherlock engagement.'},
      },['DreamDex API','D1 history','Calculated by DreamDex Market Data'],run?'fresh':'unavailable'),200,'public, max-age=60')
    }

    if(path==='/api/export/trades.csv'){
      const symbol=url.searchParams.get('symbol'); if(!symbol)return fail(env,400,'missing_symbol','A symbol query parameter is required.')
      if(!await knownMarket(env,symbol))return fail(env,404,'unknown_symbol','The requested market is not active or known.')
      const {rows}=await listTrades(env,symbol,url,5000)
      const body=toCsv(['symbol','id','timestamp_utc','side','price','amount','cost_usdso','large_trade','relative_whale'],rows.map(x=>[symbol,x.id,new Date(x.timestamp).toISOString(),x.side,x.price,x.amount,x.cost,Boolean(x.fixedWhale),Boolean(x.relativeWhale)]))
      return new Response(body,{headers:{...securityHeaders(env),'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="${symbol.replaceAll(/[^A-Za-z0-9_.-]/g,'_')}-trades.csv"`}})
    }
    if(path==='/api/export/report.json'){
      const id=url.searchParams.get('id');if(!id)return fail(env,400,'missing_report','A report id is required.')
      const row=await env.DB.prepare('SELECT payload_json FROM reports WHERE environment=? AND report_id=?').bind(env.APP_ENV,id).first<{payload_json:string}>()
      if(!row)return fail(env,404,'report_not_found','The requested report was not found.')
      return new Response(row.payload_json,{headers:{...securityHeaders(env),'content-type':'application/json; charset=utf-8','content-disposition':`attachment; filename="${id.replaceAll(/[^A-Za-z0-9_.-]/g,'_')}.json"`}})
    }
    return fail(env,404,'not_found','API route not found.')
  } catch(error) {
    if(error instanceof UpstreamError)return fail(env,error.status>=400&&error.status<500?error.status:502,error.name,error.message)
    if(error instanceof Error && ['invalid_cursor','invalid_filters'].includes(error.message))return fail(env,400,error.message,'The supplied filters or cursor are invalid.')
    console.error('request_failed', error instanceof Error ? error.message : 'unknown')
    return fail(env,500,'internal_error','The request could not be completed.')
  }
}
