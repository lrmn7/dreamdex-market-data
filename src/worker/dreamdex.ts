import type { ZodType } from 'zod'
import { orderBooksSchema, tickersSchema, type OrderBook, type Ticker } from '../shared/schemas'
import type { Env } from './types'

export class UpstreamError extends Error {
  constructor(public readonly name: string, public readonly status = 502, message = 'DreamDex data is temporarily unavailable') {
    super(message)
  }
}

const retryable = (status: number) => status === 429 || status >= 500
const safeNames: Record<string, string> = {
  market_not_found: 'The requested market was not found.',
  invalid_param: 'One or more request parameters are invalid.',
  invalid_interval: 'The requested candle interval is invalid.',
  no_liquidity: 'No liquidity is currently available.',
  bad_gateway: 'DreamDex is temporarily unavailable.',
  rpc_unavailable: 'Somnia RPC is temporarily unavailable.',
}

export class DreamDexClient {
  private readonly base: string
  constructor(private readonly env: Env) { this.base = env.DREAMDEX_HTTP_BASE_URL.replace(/\/$/, '') + '/v0' }

  async get<T>(path: string, schema: ZodType<T>, query?: URLSearchParams): Promise<T> {
    const url = `${this.base}${path}${query?.size ? `?${query}` : ''}`
    let last: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'DreamDex-Market-Data/1.0' } })
        const body = await response.json().catch(() => null) as { name?: string } | null
        if (!response.ok) {
          const name = body?.name ?? 'upstream_error'
          if (!retryable(response.status) || attempt === 2) throw new UpstreamError(name, response.status, safeNames[name])
          last = new UpstreamError(name, response.status)
        } else {
          const parsed = schema.safeParse(body)
          if (!parsed.success) throw new UpstreamError('malformed_upstream_payload', 502, 'DreamDex returned an unexpected response.')
          return parsed.data
        }
      } catch (error) {
        if (error instanceof UpstreamError && (!retryable(error.status) || attempt === 2)) throw error
        last = error
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(800, 100 * 2 ** attempt + Math.random() * 100)))
    }
    throw last instanceof Error ? last : new UpstreamError('network_error')
  }

  orderBooks(symbols: string[], depth = 100): Promise<OrderBook[]> {
    const query = new URLSearchParams({ depth: String(depth) })
    symbols.forEach((symbol) => query.append('symbols', symbol))
    return this.get('/orderbooks', orderBooksSchema, query).then((x) => 'orderbooks' in x ? x.orderbooks : x.orderBooks)
  }

  async tickers(symbols?: string[]): Promise<Ticker[]> {
    const query = new URLSearchParams()
    symbols?.forEach((symbol) => query.append('symbols', symbol))
    const response = await this.get<{ symbols: Ticker[] } | { tickers: Ticker[] }>('/tickers', tickersSchema, query)
    return 'symbols' in response ? response.symbols : response.tickers
  }
}

export async function mapConcurrent<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await task(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
