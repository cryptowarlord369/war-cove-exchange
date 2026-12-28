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
 * Full timeframe ladder ordered small to big: 3M, 1H, 6H, Day, Week, Month.
 * WS channel names verified directly against wss://fapi.bitunix.com/public/.
 */
export const TIMEFRAMES: readonly TimeframeSpec[] = [
  { id: '3m', label: '3M', bitunixRestInterval: '3m', bitunixWsChannel: 'market_kline_3min', maxPages: 4 },
  { id: '1h', label: '1H', bitunixRestInterval: '1h', bitunixWsChannel: 'market_kline_60min', maxPages: 5 },
  { id: '6h', label: '6H', bitunixRestInterval: '6h', bitunixWsChannel: 'market_kline_6h', maxPages: 5 },
  { id: '1d', label: 'Day', bitunixRestInterval: '1d', bitunixWsChannel: 'market_kline_1day', maxPages: 6 },
  { id: '1w', label: 'Week', bitunixRestInterval: '1w', bitunixWsChannel: 'market_kline_1week', maxPages: null },
  { id: '1M', label: 'Month', bitunixRestInterval: '1M', bitunixWsChannel: 'market_kline_1month', maxPages: null },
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

/**
 * Compute the UTC close timestamp (ms) of the currently forming candle for `nowMs` and `tf`.
 * Rolls forward immediately when `nowMs` reaches a boundary (so countdown resets at the new candle).
 */
export function getCandleCloseMs(nowMs: number, tf: Timeframe): number {
  const d = new Date(nowMs);
  if (tf === '1M') {
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  if (tf === '1w') {
    const day = d.getUTCDay(); // 0=Sun..6=Sat
    const diffToMonday = day === 0 ? 6 : day - 1;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMonday + 7);
  }
  const stepMsMap: Record<Exclude<Timeframe, '1M' | '1w'>, number> = {
    '1d': 86_400_000,
    '6h': 21_600_000,
    '1h': 3_600_000,
    '3m': 180_000,
  };
  const stepMs = stepMsMap[tf];
  return (Math.floor(nowMs / stepMs) + 1) * stepMs;
}

/**
 * Format a remaining candle duration:
 *   - under 1 hour: MM:SS
 *   - under 1 day:  HH:MM:SS
 *   - 1 day or more (Week/Month): Xd HH:MM:SS
 */
export function formatCandleCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');

  if (days > 0) {
    return `${days}d ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  if (totalSec >= 3600) {
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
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
 * Returns true when `nextBucketSec` is strictly more than ONE timeframe interval after `prevBucketSec`.
 * Uses exact calendar-month logic for `1M` so 28/29/30/31-day months never trigger false gaps.
 */
export function isMoreThanOneIntervalAfter(
  prevBucketSec: number,
  nextBucketSec: number,
  tf: Timeframe
): boolean {
  if (nextBucketSec <= prevBucketSec) return false;
  if (tf === '1M') {
    const d = new Date(prevBucketSec * 1000);
    const nextMonthSec = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000);
    return nextBucketSec > nextMonthSec;
  }
  const stepSecMap: Record<Exclude<Timeframe, '1M'>, number> = {
    '1w': 604_800,
    '1d': 86_400,
    '6h': 21_600,
    '1h': 3_600,
    '3m': 180,
  };
  return nextBucketSec - prevBucketSec > stepSecMap[tf];
}

/**
 * Incrementally apply a live developing raw candle update without mutating prior HA candles.
 * When `tf` is supplied and a gap of >1 interval separates the live candle from history,
 * seeds a fresh HA segment from the live candle itself instead of chaining across the gap.
 */
export function updateLiveHeikinAshi(
  haHistory: readonly OhlcCandle[],
  liveRaw: OhlcCandle,
  tf?: Timeframe
): {
  candle: OhlcCandle;
  isNewBucket: boolean;
  isGapSeed: boolean;
  gapStartedAtSec: number | null;
  nextHistory: OhlcCandle[];
} {
  if (haHistory.length === 0) {
    const candle = computeNextHa(liveRaw, null);
    return {
      candle,
      isNewBucket: true,
      isGapSeed: false,
      gapStartedAtSec: null,
      nextHistory: [candle],
    };
  }

  const lastHa = haHistory[haHistory.length - 1];
  if (liveRaw.time === lastHa.time) {
    // Recompute only the developing candle using the candle immediately BEFORE it,
    // UNLESS that prior candle sits across a >1-interval gap (keep segment seed isolated!).
    const candidatePrev = haHistory.length >= 2 ? haHistory[haHistory.length - 2] : null;
    const hasGapBefore =
      candidatePrev !== null && tf !== undefined && isMoreThanOneIntervalAfter(candidatePrev.time, liveRaw.time, tf);
    const prevHa = hasGapBefore ? null : candidatePrev;
    const candle = computeNextHa(liveRaw, prevHa);
    const nextHistory = haHistory.slice(0, -1);
    nextHistory.push(candle);
    return {
      candle,
      isNewBucket: false,
      isGapSeed: hasGapBefore,
      gapStartedAtSec: hasGapBefore ? liveRaw.time : null,
      nextHistory,
    };
  }

  if (liveRaw.time > lastHa.time) {
    const hasGap = tf !== undefined && isMoreThanOneIntervalAfter(lastHa.time, liveRaw.time, tf);
    const candle = computeNextHa(liveRaw, hasGap ? null : lastHa);
    return {
      candle,
      isNewBucket: true,
      isGapSeed: hasGap,
      gapStartedAtSec: hasGap ? liveRaw.time : null,
      nextHistory: [...haHistory, candle],
    };
  }

  // Stale tick older than latest candle — ignore safely
  return {
    candle: lastHa,
    isNewBucket: false,
    isGapSeed: false,
    gapStartedAtSec: null,
    nextHistory: [...haHistory],
  };
}
