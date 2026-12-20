export type Timeframe = '1M' | '1w' | '1d' | '6h' | '1h' | '3m';

export interface TimeframeSpec {
  id: Timeframe;
  label: string;
  bitunixRestInterval: Timeframe;
  bitunixWsChannel: string;
  /** Default number of backward pagination calls (200 candles each). `null` = load all available. */
  maxPages: number | null;
}

/**
 * Full timeframe ladder per BRIEF.md: Month / Week / Day / 6H / 1H / 3M.
 * WS channel names verified directly against wss://fapi.bitunix.com/public/.
 */
export const TIMEFRAMES: readonly TimeframeSpec[] = [
  { id: '1M', label: 'Month', bitunixRestInterval: '1M', bitunixWsChannel: 'market_kline_1month', maxPages: null },
  { id: '1w', label: 'Week', bitunixRestInterval: '1w', bitunixWsChannel: 'market_kline_1week', maxPages: null },
  { id: '1d', label: 'Day', bitunixRestInterval: '1d', bitunixWsChannel: 'market_kline_1day', maxPages: 6 },
  { id: '6h', label: '6H', bitunixRestInterval: '6h', bitunixWsChannel: 'market_kline_6h', maxPages: 5 },
  { id: '1h', label: '1H', bitunixRestInterval: '1h', bitunixWsChannel: 'market_kline_60min', maxPages: 5 },
  { id: '3m', label: '3M', bitunixRestInterval: '3m', bitunixWsChannel: 'market_kline_3min', maxPages: 4 },
];

export interface OhlcCandle {
  /** Unix timestamp in seconds (lightweight-charts UTCTimestamp scale) */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

/**
 * Compute UTC candle open timestamp (seconds) for a given event timestamp (ms) and timeframe.
 * Matches Bitunix kline bucket alignment (Monday 00:00 UTC for 1w, 1st of month 00:00 UTC for 1M).
 */
export function getCandleBucketSec(eventTimeMs: number, tf: Timeframe): number {
  const d = new Date(eventTimeMs);
  if (tf === '1M') {
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
  }
  if (tf === '1w') {
    const day = d.getUTCDay(); // 0=Sun..6=Sat
    const diffToMonday = day === 0 ? 6 : day - 1;
    const mondayMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMonday);
    return Math.floor(mondayMs / 1000);
  }
  const sec = Math.floor(eventTimeMs / 1000);
  const stepMap: Record<Exclude<Timeframe, '1M' | '1w'>, number> = {
    '1d': 86400,
    '6h': 21600,
    '1h': 3600,
    '3m': 180,
  };
  const step = stepMap[tf];
  return Math.floor(sec / step) * step;
}

function computeNextHa(raw: OhlcCandle, prevHa: OhlcCandle | null): OhlcCandle {
  const haClose = (raw.open + raw.high + raw.low + raw.close) / 4;
  const haOpen = prevHa ? (prevHa.open + prevHa.close) / 2 : (raw.open + raw.close) / 2;
  const haHigh = Math.max(raw.high, haOpen, haClose);
  const haLow = Math.min(raw.low, haOpen, haClose);
  return {
    time: raw.time,
    open: haOpen,
    high: haHigh,
    low: haLow,
    close: haClose,
    volume: raw.volume,
  };
}

/**
 * Convert ascending raw OHLC candles into Heikin Ashi candles.
 * Input does not need to be pre-sorted; output is guaranteed ascending and deduplicated by `time`.
 */
export function toHeikinAshi(rawCandles: readonly OhlcCandle[]): OhlcCandle[] {
  if (rawCandles.length === 0) return [];
  const byTime = new Map<number, OhlcCandle>();
  for (const c of rawCandles) {
    byTime.set(c.time, c);
  }
  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  const result: OhlcCandle[] = [];
  let prevHa: OhlcCandle | null = null;
  for (const raw of sorted) {
    const ha = computeNextHa(raw, prevHa);
    result.push(ha);
    prevHa = ha;
  }
  return result;
}

/**
 * Incrementally apply a live developing raw candle update without mutating prior HA candles.
 * Returns `{ candle, isNewBucket }` so callers can feed `series.update(candle)` directly.
 */
export function updateLiveHeikinAshi(
  haHistory: readonly OhlcCandle[],
  liveRaw: OhlcCandle
): { candle: OhlcCandle; isNewBucket: boolean; nextHistory: OhlcCandle[] } {
  if (haHistory.length === 0) {
    const candle = computeNextHa(liveRaw, null);
    return { candle, isNewBucket: true, nextHistory: [candle] };
  }

  const lastHa = haHistory[haHistory.length - 1];
  if (liveRaw.time === lastHa.time) {
    // Recompute only the developing candle using the candle immediately BEFORE it
    const prevHa = haHistory.length >= 2 ? haHistory[haHistory.length - 2] : null;
    const candle = computeNextHa(liveRaw, prevHa);
    const nextHistory = haHistory.slice(0, -1);
    nextHistory.push(candle);
    return { candle, isNewBucket: false, nextHistory };
  }

  if (liveRaw.time > lastHa.time) {
    const candle = computeNextHa(liveRaw, lastHa);
    return { candle, isNewBucket: true, nextHistory: [...haHistory, candle] };
  }

  // Stale tick older than latest candle — ignore safely
  return { candle: lastHa, isNewBucket: false, nextHistory: [...haHistory] };
}
