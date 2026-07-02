import { createPublicClient, defineChain, formatUnits, http, type Address } from 'viem'
import type { Market } from '../shared/schemas'
import type { Env } from './types'

const poolAbi = [{
  type: 'function', name: 'getPoolParams', stateMutability: 'view', inputs: [], outputs: [
    { name: 'baseToken_', type: 'address' }, { name: 'quoteToken_', type: 'address' },
    { name: 'makerFeeBpsTimes1k_', type: 'uint256' }, { name: 'takerFeeBpsTimes1k_', type: 'uint256' },
    { name: 'tickSize_', type: 'uint256' }, { name: 'minQuantity_', type: 'uint256' }, { name: 'lotSize_', type: 'uint256' },
  ],
}] as const

export async function readPoolParams(env: Env, market: Market) {
  const chainId = Number(env.SOMNIA_CHAIN_ID)
  if (![5031, 50312].includes(chainId)) throw new Error('Unsupported Somnia chain ID')
  const chain = defineChain({
    id: chainId, name: chainId === 5031 ? 'Somnia Mainnet' : 'Somnia Shannon',
    nativeCurrency: { name: chainId === 5031 ? 'SOMI' : 'STT', symbol: chainId === 5031 ? 'SOMI' : 'STT', decimals: 18 },
    rpcUrls: { default: { http: [env.SOMNIA_RPC_URL] } },
    blockExplorers: { default: { name: 'Somnia Explorer', url: env.SOMNIA_EXPLORER_URL } },
  })
  const client = createPublicClient({ chain, transport: http(env.SOMNIA_RPC_URL, { timeout: 5_000, retryCount: 1 }) })
  const [values, blockNumber] = await Promise.all([
    client.readContract({ address: market.contract as Address, abi: poolAbi, functionName: 'getPoolParams' }),
    client.getBlockNumber(),
  ])
  const [baseToken, quoteToken, makerFeeBpsTimes1k, takerFeeBpsTimes1k, tickSizeRaw, minQuantityRaw, lotSizeRaw] = values
  const normalized = {
    baseToken, quoteToken, makerFeeBpsTimes1k: makerFeeBpsTimes1k.toString(), takerFeeBpsTimes1k: takerFeeBpsTimes1k.toString(),
    tickSizeRaw: tickSizeRaw.toString(), minQuantityRaw: minQuantityRaw.toString(), lotSizeRaw: lotSizeRaw.toString(),
    tickSize: formatUnits(tickSizeRaw, market.quoteDecimals), minQuantity: formatUnits(minQuantityRaw, market.baseDecimals), lotSize: formatUnits(lotSizeRaw, market.baseDecimals),
  }
  const mismatches = [
    normalized.baseToken.toLowerCase() !== market.base.toLowerCase() && 'baseToken',
    normalized.quoteToken.toLowerCase() !== market.quote.toLowerCase() && 'quoteToken',
    normalized.tickSize !== market.tickSize && 'tickSize',
    normalized.minQuantity !== market.minQuantity && 'minQuantity',
    normalized.lotSize !== market.lotSize && 'lotSize',
  ].filter(Boolean)
  return {
    chainId, contractAddress: market.contract, explorerUrl: `${env.SOMNIA_EXPLORER_URL.replace(/\/$/, '')}/address/${market.contract}`,
    blockNumber: blockNumber.toString(), readAt: Date.now(), api: market, onchain: normalized, mismatches,
  }
}
