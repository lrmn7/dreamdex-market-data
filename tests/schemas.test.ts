import { describe, expect, it } from 'vitest'
import { wsMessageSchema } from '../src/shared/schemas'

describe('DreamDex public websocket schemas',()=>{
  it('accepts documented public snapshots',()=>expect(wsMessageSchema.safeParse({channel:'orderbook',type:'snapshot',symbol:'SOMI:USDso',bids:[{price:'1','quantity':'2'}],asks:[],timestamp:1}).success).toBe(true))
  it('rejects malformed decimal updates before state mutation',()=>expect(wsMessageSchema.safeParse({channel:'orderbook',type:'update',symbol:'SOMI:USDso',bids:[{price:'NaN',quantity:'2'}],timestamp:1}).success).toBe(false))
  it('treats trade side as a constrained aggressor side',()=>expect(wsMessageSchema.safeParse({channel:'trades',type:'update',symbol:'SOMI:USDso',trade:{id:'1',price:'1',quantity:'2',side:'maker',timestamp:1}}).success).toBe(false))
})
