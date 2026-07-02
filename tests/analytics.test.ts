import { describe, expect, it } from 'vitest'
import { classifyWhale, classifyWhaleSeries, midpointAndSpread, nearestRank, orderBookMetrics, reportWindow, simulateSlippage, topMover, tradeFlow, volumeSpike } from '../src/shared/analytics'
import { csvCell, toCsv } from '../src/shared/csv'

describe('decimal market analytics',()=>{
  it('preserves exact midpoint and spread strings',()=>expect(midpointAndSpread('1.01','1.03')).toEqual({midpoint:'1.02',absoluteSpread:'0.02',spreadBps:'196.0784313725490196078431372549019607843'}))
  it('calculates band depth and bounded imbalance',()=>{const result=orderBookMetrics([{price:'99',quantity:'2'},{price:'98',quantity:'9'}],[{price:'101',quantity:'1'},{price:'103',quantity:'9'}]);expect(result.bands?.[1]).toMatchObject({bidBase:'2',askBase:'1',bidNotional:'198',askNotional:'101'});expect(Number(result.bands?.[1].imbalance)).toBeCloseTo(97/299)})
  it('calculates VWAP, CVD, mean and median',()=>expect(tradeFlow([{price:'2',amount:'2',cost:'4',side:'buy',timestamp:1},{price:'4',amount:'1',cost:'4',side:'sell',timestamp:2}])).toMatchObject({vwap:'2.666666666666666666666666666666666666666',cvd:'0',meanCost:'4',medianCost:'4'}))
  it('uses nearest-rank P99 and only enables relative whales at the minimum sample',()=>{const costs=Array.from({length:100},(_,i)=>String(i+1));expect(nearestRank(costs,.99)).toBe('99');expect(classifyWhale('99',costs.slice(0,99),'10000',.99,100).relative).toBe(false);expect(classifyWhale('99',costs,'10000',.99,100)).toMatchObject({relative:true,relativeThreshold:'99',relativeSampleCount:100})})
  it('classifies the fixed threshold exactly',()=>{expect(classifyWhale('10000',[]).fixed).toBe(true);expect(classifyWhale('9999.999',[]).fixed).toBe(false)})
  it('classifies a rolling series using only earlier trades',()=>{const previous=Array.from({length:100},(_,i)=>({id:String(i),timestamp:i,cost:String(i+1)}));const result=classifyWhaleSeries([{id:'next',timestamp:101,cost:'99'}],previous,'10000',.99,100)[0];expect(result).toMatchObject({relative:true,relativeThreshold:'99',relativeSampleCount:100})})
  it('handles the documented four-market maximum page without repeated sorting',()=>{const page=Array.from({length:1000},(_,i)=>({id:String(i).padStart(4,'0'),timestamp:i,cost:String(i+1)}));for(let market=0;market<4;market++)expect(classifyWhaleSeries(page,[]).length).toBe(1000)})
  it('simulates buy and sell order-book consumption and partial fills',()=>{expect(simulateSlippage([{price:'10',quantity:'2'},{price:'11',quantity:'2'}],'buy','3')).toMatchObject({status:'filled',filledAmount:'3',averagePrice:'10.33333333333333333333333333333333333333',worstPrice:'11',quoteNotional:'31'});expect(simulateSlippage([{price:'10',quantity:'1'}],'sell','2')).toMatchObject({status:'insufficient_liquidity',filledAmount:'1',fillPercentage:'50'})})
  it('handles empty books and exact fills',()=>{expect(simulateSlippage([],'buy','1').status).toBe('insufficient_liquidity');expect(simulateSlippage([{price:'3',quantity:'1'}],'buy','1').status).toBe('filled')})
  it('returns unavailable volume spikes without twelve complete buckets',()=>{expect(volumeSpike('10',Array(11).fill('5'))).toBeNull();expect(volumeSpike('10',Array(12).fill('5'))).toBe('2')})
  it('builds UTC daily and weekly windows',()=>{const now=Date.UTC(2026,6,2,13);expect(reportWindow('daily',now)).toEqual({start:Date.UTC(2026,6,1),end:Date.UTC(2026,6,2)});expect(reportWindow('weekly',now)).toEqual({start:Date.UTC(2026,5,22),end:Date.UTC(2026,5,29)})})
  it('does not divide a top mover by zero',()=>{expect(topMover('0','10')).toBeNull();expect(topMover('10','12')).toBe('20')})
})

describe('CSV safety',()=>{it('prevents spreadsheet formula injection and escapes CSV',()=>{expect(csvCell('=2+2')).toBe("'=2+2");expect(toCsv(['a'],[['x,"y']])).toBe('a\r\n"x,""y"\r\n')})})
