import { z } from 'zod'

export const decimalString = z.string().regex(/^\d+(\.\d+)?$/)
export const address = z.string().regex(/^0x[a-fA-F0-9]{40}$/)
export const side = z.enum(['buy', 'sell'])
export const priceLevelSchema = z.object({ price: decimalString, quantity: decimalString })

export const marketSchema = z.object({
  symbol: z.string().min(3), contract: address, base: address, quote: address,
  baseDecimals: z.number().int().nonnegative(), quoteDecimals: z.number().int().nonnegative(),
  tickSize: decimalString, lotSize: decimalString, minQuantity: decimalString,
}).passthrough()
export const marketsSchema = z.object({ markets: z.array(marketSchema) })
export const currenciesSchema = z.object({ currencies: z.array(z.object({ code: z.string() }).passthrough()) }).passthrough()

export const tradeSchema = z.object({
  id: z.string(), timestamp: z.number().int(), symbol: z.string().optional(), side,
  price: decimalString, amount: decimalString, cost: decimalString,
}).passthrough()
export const tradesSchema = z.object({ symbol: z.string(), trades: z.array(tradeSchema) }).passthrough()

export const tickerSchema = z.object({
  symbol: z.string(), timestamp: z.number().int().optional(), open: decimalString.optional(), high: decimalString.optional(),
  low: decimalString.optional(), close: decimalString.optional(), volume: decimalString.optional(),
}).passthrough()
export const tickersSchema = z.union([
  z.object({ symbols: z.array(tickerSchema) }).passthrough(),
  z.object({ tickers: z.array(tickerSchema) }).passthrough(),
])

export const orderBookSchema = z.object({
  symbol: z.string(), bids: z.array(priceLevelSchema), asks: z.array(priceLevelSchema), timestamp: z.number().int(),
}).passthrough()
export const orderBooksSchema = z.union([
  z.object({ orderbooks: z.array(orderBookSchema) }),
  z.object({ orderBooks: z.array(orderBookSchema) }),
])

export const candleSchema = z.object({
  timestamp: z.number().int(), open: decimalString, high: decimalString, low: decimalString, close: decimalString, volume: decimalString,
})
export const candlesSchema = z.object({ symbol: z.string().optional(), candles: z.array(candleSchema) }).passthrough()
export const volumeSchema = z.object({
  symbol: z.string(), since: z.number().int(), until: z.number().int(),
  baseVolume: decimalString, baseVolumeRaw: decimalString, quoteVolume: decimalString, quoteVolumeRaw: decimalString,
})

export type Market = z.infer<typeof marketSchema>
export type Trade = z.infer<typeof tradeSchema>
export type Ticker = z.infer<typeof tickerSchema>
export type OrderBook = z.infer<typeof orderBookSchema>

export const wsMessageSchema = z.discriminatedUnion('channel', [
  z.object({ channel: z.literal('orderbook'), type: z.enum(['snapshot', 'update']), symbol: z.string(), bids: z.array(priceLevelSchema).optional(), asks: z.array(priceLevelSchema).optional(), timestamp: z.number().int() }),
  z.object({ channel: z.literal('ohlcv'), type: z.enum(['snapshot', 'update']), symbol: z.string(), timeframe: z.string(), candles: z.array(candleSchema).optional(), candle: candleSchema.optional() }),
  z.object({ channel: z.literal('trades'), type: z.enum(['snapshot', 'update']), symbol: z.string(), trades: z.array(z.object({ id: z.string(), price: decimalString, quantity: decimalString, side, timestamp: z.number().int() })).optional(), trade: z.object({ id: z.string(), price: decimalString, quantity: decimalString, side, timestamp: z.number().int() }).optional() }),
  z.object({ channel: z.literal('error'), type: z.literal('error'), message: z.string() }),
])

export type Source = 'DreamDex API' | 'DreamDex WebSocket' | 'Somnia on-chain read' | 'Calculated by DreamDex Market Data' | 'D1 history'
export type Freshness = 'live' | 'fresh' | 'stale' | 'partial' | 'offline' | 'unavailable'
export type Envelope<T> = {
  data: T | null
  meta: { version: 'v1'; source: Source | Source[]; freshness: Freshness; generatedAt: number; warnings: string[] }
  error?: { code: string; message: string; details?: unknown }
}
