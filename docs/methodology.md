# Methodology

All final financial calculations use `decimal.js-light`; exact API strings remain stored alongside numeric projections used only for indexing and coarse filtering. Derived values are labeled **Calculated by DreamDex Market Data**.

## Market metrics

- Midpoint: `(best bid + best ask) / 2`.
- Absolute spread: `best ask - best bid`.
- Spread bps: `absolute spread / midpoint × 10,000`.
- Depth bands include levels within 0.5%, 1%, and 2% of midpoint. Quote notional is `price × base quantity`.
- Imbalance: `(bid notional - ask notional) / (bid notional + ask notional)`; unavailable when the denominator is zero.
- VWAP: `sum(trade cost) / sum(trade amount)`.
- CVD in USDso: buy-aggressor cost minus sell-aggressor cost.
- A 5-minute volume spike compares the current bucket with the median of the previous 12 complete buckets. It is unavailable with insufficient history.

Only executed trades contribute to trade flow. Resting order-book changes are never described as completed buying or selling.

## Whale labels

- **LARGE TRADE**: cost is at least the configured threshold, default 10,000 USDso.
- **RELATIVE WHALE**: cost reaches the nearest-rank P99 of earlier trades in the same market’s rolling 24-hour window.
- Relative classification requires at least 100 earlier observations. The current trade is excluded from its own threshold.
- One trade may receive both labels. Threshold and sample count are retained with each event.
- No wallet address is displayed or inferred.

## Slippage simulation

A local buy consumes asks from lowest price upward; a local sell consumes bids from highest downward. Results include requested/filled amount, percentage, average and worst price, quote notional, and impact against the initial best price. Partial fills are explicit. Every result is labeled `LOCAL ORDER-BOOK SIMULATION — NOT A DREAMDEX QUOTE`.

## Report coverage

Reports use half-open UTC windows. Coverage compares expected market-minutes with persisted metric minutes and includes gaps and warnings. Missing source values remain unavailable rather than becoming zero.
