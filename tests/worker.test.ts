import { beforeAll, describe, expect, it } from 'vitest'
import { env } from 'cloudflare:workers'
import { applyD1Migrations } from 'cloudflare:test'
import { handleApi } from '../src/worker/api'
import type { Env } from '../src/worker/types'

const workerEnv=env as unknown as Env
beforeAll(async()=>{await applyD1Migrations(env.DB,env.TEST_MIGRATIONS);await applyD1Migrations(env.DB,env.TEST_MIGRATIONS);await env.DB.prepare(`INSERT OR IGNORE INTO markets (environment,symbol,contract_address,base_address,quote_address,base_decimals,quote_decimals,tick_size,lot_size,min_quantity,metadata_json,ingested_at,active) VALUES ('mainnet','SOMI:USDso','0x035De7403eac6872787779CCA7CCF1b4CDb61379','0x28f34DeFd2b4CB48d9eE6d89f2Be4Bc601694c00','0x00000022dA000002656c64D9eA6011ea952D008A',18,18,'0.0001','0.01','1','{}',0,1)`).run()})

describe('GET-only public API',()=>{
  it('reports D1 health without exposing bindings',async()=>{const response=await handleApi(new Request('https://pulse.test/api/health'),workerEnv);expect(response.status).toBe(200);const body:any=await response.json();expect(body.data.database).toBe('ok');expect(JSON.stringify(body)).not.toContain('SOMNIA_RPC_URL')})
  it('rejects mutation methods',async()=>expect((await handleApi(new Request('https://pulse.test/api/health',{method:'POST'}),workerEnv)).status).toBe(405))
  it('returns a safe unknown-symbol error',async()=>{const response=await handleApi(new Request('https://pulse.test/api/markets/NOPE%3AUSDso/trades'),workerEnv);expect(response.status).toBe(404);const body:any=await response.json();expect(body.error.code).toBe('unknown_symbol')})
  it('rejects invalid report and export requests',async()=>{expect((await handleApi(new Request('https://pulse.test/api/export/trades.csv'),workerEnv)).status).toBe(400);expect((await handleApi(new Request('https://pulse.test/api/export/report.json'),workerEnv)).status).toBe(400)})
  it('validates public volume windows before contacting DreamDex',async()=>expect((await handleApi(new Request(`https://pulse.test/api/markets/SOMI%3AUSDso/volume?since=1&until=${Date.now()}`),workerEnv)).status).toBe(400))
})
