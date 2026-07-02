import Decimal from 'decimal.js-light'

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP })

export type Side = 'buy' | 'sell'
export type PriceLevel = { price: string; quantity: string }
export type TradeValue = { price: string; amount: string; cost: string; side: Side; timestamp: number; id?: string }

const D = (value: string | number | Decimal) => new Decimal(value)
const text = (value: Decimal) => value.toFixed()

export function midpointAndSpread(bestBid?: string, bestAsk?: string) {
  if (!bestBid || !bestAsk) return null
  const bid = D(bestBid)
  const ask = D(bestAsk)
  if (bid.lte(0) || ask.lt(bid)) return null
  const midpoint = bid.plus(ask).div(2)
  const absoluteSpread = ask.minus(bid)
  return {
    midpoint: text(midpoint),
    absoluteSpread: text(absoluteSpread),
    spreadBps: midpoint.isZero() ? null : text(absoluteSpread.div(midpoint).times(10_000)),
  }
}

export function orderBookMetrics(bids: PriceLevel[], asks: PriceLevel[]) {
  const sortedBids = bids.filter((x) => D(x.quantity).gt(0)).sort((a, b) => D(b.price).cmp(a.price))
  const sortedAsks = asks.filter((x) => D(x.quantity).gt(0)).sort((a, b) => D(a.price).cmp(b.price))
  const spread = midpointAndSpread(sortedBids[0]?.price, sortedAsks[0]?.price)
  if (!spread) return { bestBid: sortedBids[0]?.price ?? null, bestAsk: sortedAsks[0]?.price ?? null, spread: null, bands: null }
  const mid = D(spread.midpoint)
  const bands = ['0.005', '0.01', '0.02'].map((fraction) => {
    const f = D(fraction)
    const bidFloor = mid.times(D(1).minus(f))
    const askCeiling = mid.times(D(1).plus(f))
    const inBids = sortedBids.filter((x) => D(x.price).gte(bidFloor) && D(x.price).lte(mid))
    const inAsks = sortedAsks.filter((x) => D(x.price).lte(askCeiling) && D(x.price).gte(mid))
    const bidBase = inBids.reduce((sum, x) => sum.plus(x.quantity), D(0))
    const askBase = inAsks.reduce((sum, x) => sum.plus(x.quantity), D(0))
    const bidNotional = inBids.reduce((sum, x) => sum.plus(D(x.price).times(x.quantity)), D(0))
    const askNotional = inAsks.reduce((sum, x) => sum.plus(D(x.price).times(x.quantity)), D(0))
    const total = bidNotional.plus(askNotional)
    return {
      fraction,
      bidBase: text(bidBase), askBase: text(askBase),
      bidNotional: text(bidNotional), askNotional: text(askNotional),
      imbalance: total.isZero() ? null : text(bidNotional.minus(askNotional).div(total)),
    }
  })
  return { bestBid: sortedBids[0].price, bestAsk: sortedAsks[0].price, spread, bands }
}

export function tradeFlow(trades: TradeValue[]) {
  if (!trades.length) return null
  const costs = trades.map((x) => D(x.cost)).sort((a, b) => a.cmp(b))
  const amount = trades.reduce((sum, x) => sum.plus(x.amount), D(0))
  const cost = costs.reduce((sum, x) => sum.plus(x), D(0))
  const buyCost = trades.filter((x) => x.side === 'buy').reduce((sum, x) => sum.plus(x.cost), D(0))
  const sellCost = cost.minus(buyCost)
  const middle = Math.floor(costs.length / 2)
  const median = costs.length % 2 ? costs[middle] : costs[middle - 1].plus(costs[middle]).div(2)
  return {
    count: trades.length,
    totalAmount: text(amount), totalCost: text(cost),
    vwap: amount.isZero() ? null : text(cost.div(amount)),
    cvd: text(buyCost.minus(sellCost)),
    meanCost: text(cost.div(trades.length)), medianCost: text(median),
    buyCost: text(buyCost), sellCost: text(sellCost),
    buyRatio: cost.isZero() ? null : text(buyCost.div(cost)),
  }
}

export function nearestRank(values: string[], percentile = 0.99) {
  if (!values.length) return null
  const sorted = values.map(D).sort((a, b) => a.cmp(b))
  const rank = Math.max(1, Math.ceil(percentile * sorted.length))
  return text(sorted[rank - 1])
}

export function classifyWhale(cost: string, previous24hCosts: string[], fixedThreshold = '10000', percentile = 0.99, minSample = 100) {
  const threshold = previous24hCosts.length >= minSample ? nearestRank(previous24hCosts, percentile) : null
  return {
    fixed: D(cost).gte(fixedThreshold),
    relative: threshold ? D(cost).gte(threshold) : false,
    relativeThreshold: threshold,
    relativeSampleCount: previous24hCosts.length,
  }
}

export type TradeCostPoint = { cost: string; timestamp: number; id: string }

export function classifyWhaleSeries(incoming: TradeCostPoint[], previous: TradeCostPoint[], fixedThreshold = '10000', percentile = 0.99, minSample = 100) {
  const trades = [...incoming].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
  const queue = [...previous].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
  const costs = queue.map((x) => x.cost).sort((a, b) => D(a).cmp(b))
  let head = 0
  const lowerBound = (cost: string) => {
    let low = 0, high = costs.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (D(costs[middle]).lt(cost)) low = middle + 1
      else high = middle
    }
    return low
  }
  return trades.map((trade) => {
    const cutoff = trade.timestamp - 86_400_000
    while (head < queue.length && queue[head].timestamp < cutoff) {
      const index = lowerBound(queue[head++].cost)
      if (index < costs.length) costs.splice(index, 1)
    }
    const threshold = costs.length >= minSample ? costs[Math.max(0, Math.ceil(percentile * costs.length) - 1)] : null
    const result = {
      trade,
      fixed: D(trade.cost).gte(fixedThreshold),
      relative: threshold ? D(trade.cost).gte(threshold) : false,
      relativeThreshold: threshold,
      relativeSampleCount: costs.length,
    }
    costs.splice(lowerBound(trade.cost), 0, trade.cost)
    queue.push(trade)
    return result
  })
}

export function simulateSlippage(levels: PriceLevel[], side: Side, requestedAmount: string) {
  const requested = D(requestedAmount)
  if (requested.lte(0)) throw new Error('Requested amount must be positive')
  const ordered = levels.filter((x) => D(x.quantity).gt(0)).sort((a, b) => side === 'buy' ? D(a.price).cmp(b.price) : D(b.price).cmp(a.price))
  if (!ordered.length) return { status: 'insufficient_liquidity' as const, requestedAmount, filledAmount: '0', fillPercentage: '0', averagePrice: null, worstPrice: null, quoteNotional: '0', impactBps: null }
  let remaining = requested
  let filled = D(0)
  let quote = D(0)
  let worst: string | null = null
  for (const level of ordered) {
    if (remaining.isZero()) break
    const available = D(level.quantity)
    const take = remaining.lte(available) ? remaining : available
    filled = filled.plus(take)
    quote = quote.plus(take.times(level.price))
    remaining = remaining.minus(take)
    worst = level.price
  }
  const average = filled.isZero() ? null : quote.div(filled)
  const initial = D(ordered[0].price)
  const impact = average && !initial.isZero()
    ? (side === 'buy' ? average.minus(initial) : initial.minus(average)).div(initial).times(10_000)
    : null
  return {
    status: remaining.isZero() ? 'filled' as const : 'insufficient_liquidity' as const,
    requestedAmount, filledAmount: text(filled), fillPercentage: text(filled.div(requested).times(100)),
    averagePrice: average ? text(average) : null, worstPrice: worst,
    quoteNotional: text(quote), impactBps: impact ? text(impact.lt(0) ? D(0) : impact) : null,
  }
}

export function volumeSpike(current: string, previousComplete: string[]) {
  if (previousComplete.length < 12) return null
  const median = nearestRank(previousComplete.slice(-12), 0.5)
  return !median || D(median).isZero() ? null : text(D(current).div(median))
}

export function reportWindow(type: 'daily' | 'weekly', now: number) {
  const date = new Date(now)
  const today = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  if (type === 'daily') return { start: today - 86_400_000, end: today }
  const day = new Date(today).getUTCDay() || 7
  const end = today - (day - 1) * 86_400_000
  return { start: end - 7 * 86_400_000, end }
}

export function topMover(open?: string | null, close?: string | null) {
  if (!open || !close || D(open).isZero()) return null
  return text(D(close).minus(open).div(open).times(100))
}
