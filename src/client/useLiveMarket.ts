import { useEffect, useRef, useState } from 'react'
import { wsMessageSchema, type OrderBook } from '../shared/schemas'

export type Transport = 'LIVE WS'|'REST FALLBACK'|'RECONNECTING'|'OFFLINE'

export function useLiveMarket(symbol: string) {
  const [transport,setTransport]=useState<Transport>('RECONNECTING')
  const [book,setBook]=useState<OrderBook|null>(null)
  const [trades,setTrades]=useState<any[]>([])
  const [candles,setCandles]=useState<any[]>([])
  const attempts=useRef(0)

  useEffect(()=>{
    let closed=false, socket:WebSocket|undefined, heartbeat:number|undefined, reconnect:number|undefined, poll:number|undefined,restInterval=10_000
    let bookReady=false,candlesReady=false,tradesReady=false
    const rest=async()=>{
      if(closed||!navigator.onLine){setTransport('OFFLINE');return}
      setTransport('REST FALLBACK')
      try{
        const [b,t,c]=await Promise.all<any>([
          fetch(`/api/markets/${encodeURIComponent(symbol)}/orderbook`).then(r=>r.json() as Promise<any>),
          fetch(`/api/markets/${encodeURIComponent(symbol)}/trades?limit=100`).then(r=>r.json() as Promise<any>),
          fetch(`/api/markets/${encodeURIComponent(symbol)}/candles?interval=1m&limit=300`).then(r=>r.json() as Promise<any>),
        ])
        if(!closed){if(b.data)setBook(b.data);if(t.data?.trades)setTrades(t.data.trades);if(c.data?.candles)setCandles(c.data.candles)}
      }catch{if(!navigator.onLine)setTransport('OFFLINE')}
    }
    const scheduleRest=()=>{void rest();poll=window.setInterval(rest,restInterval)}
    const connect=async()=>{
      if(closed)return
      setTransport(attempts.current?'RECONNECTING':'RECONNECTING')
      try{
        const config:any=await fetch('/api/transparency').then(r=>r.json())
        const wsUrl=config.data?.sources?.websocket
        restInterval=Number(config.data?.restFallbackIntervalSeconds??10)*1000
        if(!wsUrl)throw new Error('No websocket URL')
        socket=new WebSocket(wsUrl)
        socket.onopen=()=>{
          attempts.current=0;bookReady=false;candlesReady=false;tradesReady=false;setTransport('LIVE WS')
          socket?.send(JSON.stringify({operation:'subscribe',channel:'orderbook',params:{symbols:[symbol]}}))
          socket?.send(JSON.stringify({operation:'subscribe',channel:'trades',params:{symbols:[symbol],limit:100}}))
          socket?.send(JSON.stringify({operation:'subscribe',channel:'ohlcv',params:{symbol,timeframe:'1m'}}))
          heartbeat=window.setInterval(()=>socket?.readyState===WebSocket.OPEN&&socket.send(JSON.stringify({operation:'ping'})),25_000)
          if(poll)clearInterval(poll)
        }
        socket.onmessage=(event)=>{
          let raw:unknown;try{raw=JSON.parse(event.data)}catch{return}
          const parsed=wsMessageSchema.safeParse(raw);if(!parsed.success)return
          const message=parsed.data
          if(message.channel==='orderbook'){
            if(message.type==='snapshot'){bookReady=true;setBook({symbol:message.symbol,bids:message.bids??[],asks:message.asks??[],timestamp:message.timestamp})}
            else if(bookReady)setBook(previous=>{
              if(!previous)return previous
              const apply=(current:any[],updates:any[]=[])=>{const map=new Map(current.map(x=>[x.price,x.quantity]));updates.forEach(x=>x.quantity==='0'?map.delete(x.price):map.set(x.price,x.quantity));return [...map].map(([price,quantity])=>({price,quantity}))}
              return {...previous,bids:apply(previous.bids,message.bids),asks:apply(previous.asks,message.asks),timestamp:message.timestamp}
            })
          }
          if(message.channel==='trades'){
            if(message.type==='snapshot'){tradesReady=true;setTrades(message.trades??[])}
            else if(tradesReady&&message.trade)setTrades(previous=>[message.trade,...previous.filter(x=>x.id!==message.trade!.id)].slice(0,100))
          }
          if(message.channel==='ohlcv'){
            if(message.type==='snapshot'){candlesReady=true;setCandles(message.candles??[])}
            else if(candlesReady&&message.candle)setCandles(previous=>previous.at(-1)?.timestamp===message.candle!.timestamp?[...previous.slice(0,-1),message.candle]:[...previous,message.candle!].slice(-1000))
          }
        }
        socket.onerror=()=>socket?.close()
        socket.onclose=()=>{
          if(closed)return
          if(heartbeat)clearInterval(heartbeat)
          if(!poll)scheduleRest()
          const wait=Math.min(30_000,1000*2**attempts.current++)+Math.random()*500
          reconnect=window.setTimeout(connect,wait)
        }
      }catch{if(!poll)scheduleRest();reconnect=window.setTimeout(connect,Math.min(30_000,1000*2**attempts.current++))}
    }
    void connect()
    const online=()=>void connect();const offline=()=>setTransport('OFFLINE')
    addEventListener('online',online);addEventListener('offline',offline)
    return()=>{closed=true;socket?.close();if(heartbeat)clearInterval(heartbeat);if(reconnect)clearTimeout(reconnect);if(poll)clearInterval(poll);removeEventListener('online',online);removeEventListener('offline',offline)}
  },[symbol])
  return{transport,book,trades,candles}
}
