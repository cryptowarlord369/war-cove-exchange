import { getCandleBucketSec, TIMEFRAMES, type OhlcCandle, type Timeframe } from '../engine/heikinAshi';

/**
 * Strictly Bitunix PUBLIC futures market data API.
 * NO keys, NO signatures, NO auth headers, NO Binance endpoints anywhere.
 */
const REST_BASE = '/bitunix-api/api/v1/futures/market';
const WS_URL = 'wss://fapi.bitunix.com/public/';
const IS_STATIC_PAGES = import.meta.env.VITE_STATIC_PAGES === 'true';

export interface TickerSnapshot {
  symbol: string;
  markPrice: number;
  lastPrice: number;
  open24h: number;
  high24h: number;
  low24h: number;
  baseVol24h: number;
  quoteVol24h: number;
  changePct24h: number;
  indexPrice?: number;
  fundingRatePct?: number;
}

export interface DepthLevel {
  price: number;
  qty: number;
  total: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  /** Asks sorted ascending (lowest ask at index 0) */
  asks: DepthLevel[];
  /** Bids sorted descending (highest bid at index 0) */
  bids: DepthLevel[];
  spread: number;
  spreadPct: number;
  updatedAt: number;
}

interface BitunixEnvelope<T> {
  code: number;
  msg: string;
  data: T;
}

interface RawTicker {
  symbol: string;
  markPrice: string;
  lastPrice: string;
  open: string;
  last?: string;
  quoteVol: string;
  baseVol: string;
  high: string;
  low: string;
}

interface RawKline {
  open: string;
  high: string;
  low: string;
  close: string;
  baseVol: string;
  quoteVol: string;
  time: string;
}

interface RawDepth {
  asks: [string, string][];
  bids: [string, string][];
}

function buildLevels(raw: [string, string][], maxLevels: number): DepthLevel[] {
  const sliced = raw.slice(0, maxLevels);
  let running = 0;
  return sliced.map(([p, q]) => {
    const price = Number(p);
    const qty = Number(q);
    running += qty;
    return { price, qty, total: running };
  });
}

function normalizeBook(symbol: string, rawAsks: [string, string][], rawBids: [string, string][], maxLevels = 15): OrderBookSnapshot {
  const sortedAsks = [...rawAsks].sort((a, b) => Number(a[0]) - Number(b[0]));
  const sortedBids = [...rawBids].sort((a, b) => Number(b[0]) - Number(a[0]));
  const asks = buildLevels(sortedAsks, maxLevels);
  const bids = buildLevels(sortedBids, maxLevels);
  const bestAsk = asks[0]?.price ?? 0;
  const bestBid = bids[0]?.price ?? 0;
  const spread = bestAsk > 0 && bestBid > 0 ? Math.max(0, bestAsk - bestBid) : 0;
  const mid = bestAsk > 0 && bestBid > 0 ? (bestAsk + bestBid) / 2 : 0;
  const spreadPct = mid > 0 ? (spread / mid) * 100 : 0;
  return { symbol, asks, bids, spread, spreadPct, updatedAt: Date.now() };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Bitunix HTTP ${res.status} for ${url}`);
  }
  const envelope = (await res.json()) as BitunixEnvelope<T>;
  if (envelope.code !== 0) {
    throw new Error(`Bitunix API error (${envelope.code}): ${envelope.msg}`);
  }
  return envelope.data;
}

export async function fetchTickers(symbols: readonly string[]): Promise<TickerSnapshot[]> {
  if (IS_STATIC_PAGES) return []; // live WebSocket populates all 5 tickers directly
  const qs = encodeURIComponent(symbols.join(','));
  const rows = await fetchJson<RawTicker[]>(`${REST_BASE}/tickers?symbols=${qs}`);
  return rows.map((r) => {
    const open24h = Number(r.open);
    const lastPrice = Number(r.lastPrice || r.last || r.markPrice);
    const changePct24h = open24h > 0 ? ((lastPrice - open24h) / open24h) * 100 : 0;
    return {
      symbol: r.symbol,
      markPrice: Number(r.markPrice),
      lastPrice,
      open24h,
      high24h: Number(r.high),
      low24h: Number(r.low),
      baseVol24h: Number(r.baseVol),
      quoteVol24h: Number(r.quoteVol),
      changePct24h,
    };
  });
}

export async function fetchDepth(symbol: string, limit = 15): Promise<OrderBookSnapshot | null> {
  if (IS_STATIC_PAGES) return null; // live WebSocket depth_book15 populates directly
  const data = await fetchJson<RawDepth>(`${REST_BASE}/depth?symbol=${encodeURIComponent(symbol)}&limit=${limit}`);
  return normalizeBook(symbol, data.asks ?? [], data.bids ?? [], limit);
}

/**
 * Load historical klines strictly from Bitunix public API.
 * Bitunix returns newest-first with max 200 candles per call; paginate backwards via `endTime`.
 */
export async function fetchKlines(symbol: string, tf: Timeframe): Promise<OhlcCandle[]> {
  if (IS_STATIC_PAGES) {
    // Load build-time Bitunix public snapshot JSON (same-origin, zero CORS issues)
    // Live developing candle continues streaming directly from wss://fapi.bitunix.com/public/
    const snapUrl = `${import.meta.env.BASE_URL}data/klines/${symbol}_${tf}.json`;
    const res = await fetch(snapUrl);
    if (!res.ok) throw new Error(`Snapshot HTTP ${res.status} for ${symbol} ${tf}`);
    return (await res.json()) as OhlcCandle[];
  }
  const spec = TIMEFRAMES.find((t) => t.id === tf);
  if (!spec) throw new Error(`Unsupported timeframe: ${tf}`);

  const byTime = new Map<number, OhlcCandle>();
  let endTime: number | undefined;
  let page = 0;
  const pageCap = spec.maxPages ?? 30; // safety guard while still loading all Bitunix 1M/1w history

  while (page < pageCap) {
    const params = new URLSearchParams({
      symbol,
      interval: spec.bitunixRestInterval,
      limit: '200',
      type: 'LAST_PRICE',
    });
    if (endTime !== undefined) {
      params.set('endTime', String(endTime));
    }

    const batch = await fetchJson<RawKline[]>(`${REST_BASE}/kline?${params.toString()}`);
    if (!batch || batch.length === 0) break;

    let oldestMs = Infinity;
    let added = 0;
    for (const k of batch) {
      const ms = Number(k.time);
      if (ms < oldestMs) oldestMs = ms;
      const timeSec = Math.floor(ms / 1000);
      if (!byTime.has(timeSec)) {
        byTime.set(timeSec, {
          time: timeSec,
          open: Number(k.open),
          high: Number(k.high),
          low: Number(k.low),
          close: Number(k.close),
          volume: Number(k.baseVol),
        });
        added++;
      }
    }

    page++;
    // Stop when Bitunix returns fewer than a full page or makes no backward progress
    if (batch.length < 200 || !Number.isFinite(oldestMs) || added === 0) break;
    endTime = oldestMs - 1;
  }

  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export interface StreamHandlers {
  onStatus: (status: 'connecting' | 'live' | 'reconnecting' | 'error') => void;
  onTicker: (symbol: string, patch: Partial<TickerSnapshot>) => void;
  onDepth: (book: OrderBookSnapshot) => void;
  onKline: (symbol: string, tf: Timeframe, candle: OhlcCandle) => void;
}

/**
 * Managed Bitunix public WebSocket client.
 * Obeys Bitunix limits: ping heartbeat, auto-reconnect, max 5 outbound messages/sec.
 */
export class BitunixPublicStream {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private attempts = 0;
  private disposed = false;
  private activeSymbol: string;
  private activeTf: Timeframe;
  private allSymbols: readonly string[];
  private handlers: StreamHandlers;

  constructor(
    allSymbols: readonly string[],
    initialSymbol: string,
    initialTf: Timeframe,
    handlers: StreamHandlers
  ) {
    this.allSymbols = allSymbols;
    this.activeSymbol = initialSymbol;
    this.activeTf = initialTf;
    this.handlers = handlers;
  }

  start(): void {
    this.disposed = false;
    this.connect();
  }

  switchSubscription(symbol: string, tf: Timeframe): void {
    const prevSymbol = this.activeSymbol;
    const prevTf = this.activeTf;
    this.activeSymbol = symbol;
    this.activeTf = tf;

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const prevSpec = TIMEFRAMES.find((t) => t.id === prevTf);
    const nextSpec = TIMEFRAMES.find((t) => t.id === tf);

    const unsubArgs: { symbol: string; ch: string }[] = [];
    if (prevSpec && (prevSymbol !== symbol || prevTf !== tf)) {
      unsubArgs.push({ symbol: prevSymbol, ch: prevSpec.bitunixWsChannel });
    }
    if (prevSymbol !== symbol) {
      unsubArgs.push({ symbol: prevSymbol, ch: 'depth_book15' });
    }
    if (unsubArgs.length > 0) {
      this.send({ op: 'unsubscribe', args: unsubArgs });
    }

    const subArgs: { symbol: string; ch: string }[] = [];
    if (nextSpec) {
      subArgs.push({ symbol, ch: nextSpec.bitunixWsChannel });
    }
    if (prevSymbol !== symbol) {
      subArgs.push({ symbol, ch: 'depth_book15' });
    }
    if (subArgs.length > 0) {
      this.send({ op: 'subscribe', args: subArgs });
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore close errors during teardown
      }
      this.ws = null;
    }
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private connect(): void {
    if (this.disposed) return;
    this.clearTimers();
    this.handlers.onStatus(this.attempts === 0 ? 'connecting' : 'reconnecting');

    const ws = new WebSocket(WS_URL);
    this.ws = ws;

    ws.onopen = () => {
      if (this.disposed) {
        ws.close();
        return;
      }
      this.attempts = 0;
      this.handlers.onStatus('live');

      const tfSpec = TIMEFRAMES.find((t) => t.id === this.activeTf);
      const args: { symbol: string; ch: string }[] = [];

      // Subscribe tickers + mark prices for all 5 configured instruments
      for (const sym of this.allSymbols) {
        args.push({ symbol: sym, ch: 'ticker' });
        args.push({ symbol: sym, ch: 'price' });
      }
      // Subscribe active chart kline + order book
      args.push({ symbol: this.activeSymbol, ch: 'depth_book15' });
      if (tfSpec) {
        args.push({ symbol: this.activeSymbol, ch: tfSpec.bitunixWsChannel });
      }

      this.send({ op: 'subscribe', args });

      // Heartbeat every 20s (well under Bitunix 5 msg/sec limit)
      this.pingTimer = window.setInterval(() => {
        this.send({ op: 'ping', ping: Math.floor(Date.now() / 1000) });
      }, 20000);
    };

    ws.onmessage = (event) => {
      if (this.disposed) return;
      try {
        const msg = JSON.parse(String(event.data));
        this.handleMessage(msg);
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      if (!this.disposed) {
        this.handlers.onStatus('error');
      }
    };

    ws.onclose = () => {
      this.clearTimers();
      if (this.disposed) return;
      this.attempts++;
      const delay = Math.min(15000, 1000 * 2 ** Math.min(this.attempts, 4));
      this.handlers.onStatus('reconnecting');
      this.reconnectTimer = window.setTimeout(() => this.connect(), delay);
    };
  }

  private handleMessage(msg: {
    op?: string;
    ch?: string;
    symbol?: string;
    ts?: number;
    data?: Record<string, unknown>;
  }): void {
    if (!msg.ch || !msg.symbol || !msg.data) return;

    if (msg.ch === 'ticker') {
      const d = msg.data;
      const lastPrice = Number(d.la);
      const open24h = Number(d.o);
      if (Number.isFinite(lastPrice) && lastPrice > 0) {
        this.handlers.onTicker(msg.symbol, {
          symbol: msg.symbol,
          lastPrice,
          open24h: Number.isFinite(open24h) ? open24h : undefined,
          high24h: Number(d.h),
          low24h: Number(d.l),
          baseVol24h: Number(d.b),
          quoteVol24h: Number(d.q),
          changePct24h: Number(d.r),
        });
      }
      return;
    }

    if (msg.ch === 'price') {
      const d = msg.data;
      const markPrice = Number(d.mp);
      const indexPrice = Number(d.ip);
      const fundingRatePct = Number(d.fr);
      if (Number.isFinite(markPrice) && markPrice > 0) {
        this.handlers.onTicker(msg.symbol, {
          symbol: msg.symbol,
          markPrice,
          indexPrice: Number.isFinite(indexPrice) ? indexPrice : undefined,
          fundingRatePct: Number.isFinite(fundingRatePct) ? fundingRatePct : undefined,
        });
      }
      return;
    }

    if (msg.ch === 'depth_book15' && msg.symbol === this.activeSymbol) {
      const rawAsks = msg.data.a as [string, string][] | undefined;
      const rawBids = msg.data.b as [string, string][] | undefined;
      if (Array.isArray(rawAsks) && Array.isArray(rawBids)) {
        this.handlers.onDepth(normalizeBook(msg.symbol, rawAsks, rawBids, 15));
      }
      return;
    }

    if (msg.ch.startsWith('market_kline_') && msg.symbol === this.activeSymbol) {
      const spec = TIMEFRAMES.find((t) => t.id === this.activeTf);
      if (!spec || msg.ch !== spec.bitunixWsChannel) return;
      const d = msg.data;
      const open = Number(d.o);
      const high = Number(d.h);
      const low = Number(d.l);
      const close = Number(d.c);
      if (![open, high, low, close].every(Number.isFinite)) return;
      const eventMs = typeof msg.ts === 'number' ? msg.ts : Date.now();
      const bucketSec = getCandleBucketSec(eventMs, this.activeTf);
      this.handlers.onKline(msg.symbol, this.activeTf, {
        time: bucketSec,
        open,
        high,
        low,
        close,
        volume: Number(d.b) || 0,
      });
    }
  }
}
