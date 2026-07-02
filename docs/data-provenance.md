# Data provenance

This document identifies where DreamDex Market Data obtains data and which official documentation defines each integration. The links below are the public, reader-facing sources of truth.

The implementation was initially checked against timestamped local documentation snapshots. Those snapshots were development artifacts and are not required to understand or run this repository.

## Official DreamDex documentation

### HTTP API

- [Error handling](https://docs.dreamdex.io/developers/http-api/error-handling) defines stable error names used by the upstream error mapper.
- [Market data](https://docs.dreamdex.io/developers/http-api/market-data) defines public markets, currencies, order books, tickers, and market volume endpoints.
- [HTTP trading](https://docs.dreamdex.io/developers/http-api/trading) defines the public recent trades, ticker, and OHLCV candle endpoints used by this application.

DreamDex Market Data uses only public GET market-data operations. It does not use authentication, order management, builder fees, vault, wallet, or portfolio operations.

### Contracts

- [Contract specifications](https://docs.dreamdex.io/developers/contracts/contract-specifications) defines live market contracts and their relationship to DreamDex markets.
- [Contract functions](https://docs.dreamdex.io/developers/contracts/functions) defines `getPoolParams()` and its return-value order.

The Worker uses a read-only public RPC client. It does not sign or broadcast transactions.

### WebSocket API

- [Real-time feed](https://docs.dreamdex.io/developers/websocket-api/real-time-feed) defines public subscriptions and snapshot-first processing.
- [WebSocket operations](https://docs.dreamdex.io/developers/websocket-api/operations) defines protocol messages and heartbeat behavior.
- [WebSocket errors](https://docs.dreamdex.io/developers/websocket-api/errors) defines WebSocket errors and close codes.

The browser subscribes only to public order-book, OHLCV, and trades channels. REST data is used as fallback when the WebSocket feed is unavailable.

### Risk and audit information

- [DreamDex risks](https://docs.dreamdex.io/security/risks) is the source for the technical-risk summary.
- [DreamDex audits](https://docs.dreamdex.io/security/audits) is the source for the audit-status summary.

Risk and audit information is displayed as a dated documentation snapshot, not as a guarantee of current protocol status. Recheck the official pages before relying on this information.

## Somnia network configuration

Network configuration was verified on 2026-07-02 against the [official Somnia Network Info](https://docs.somnia.network/developer/network-info):

- Somnia Mainnet chain ID: `5031`
- Shannon Testnet chain ID: `50312`

## Runtime data flow

1. The scheduled Worker reads public DreamDex HTTP endpoints.
2. Validated market data and exact decimal strings are stored in Cloudflare D1.
3. Public API routes read historical data and calculated analytics from D1.
4. Market pages supplement stored data with public DreamDex WebSocket updates.
5. Read-only Somnia RPC calls compare selected on-chain pool parameters with API metadata.

Calculated values such as spread, depth, VWAP, CVD, whale classifications, and report completeness are produced by DreamDex Market Data. They are not official DreamDex metrics unless the interface explicitly identifies them as upstream values.
