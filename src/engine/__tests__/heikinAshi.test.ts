import { describe, expect, it } from 'vitest';
import {
  TIMEFRAMES,
  formatCandleCountdown,
  getCandleBucketSec,
  getCandleCloseMs,
  isMoreThanOneIntervalAfter,
  toHeikinAshi,
  updateLiveHeikinAshi,
  type OhlcCandle,
} from '../heikinAshi';

describe('Heikin Ashi transform', () => {
  it('returns empty array for empty input', () => {
    expect(toHeikinAshi([])).toEqual([]);
  });

  it('computes first and subsequent candles with exact HA formulas', () => {
    const raw: OhlcCandle[] = [
      { time: 100, open: 10, high: 14, low: 8, close: 12, volume: 100 },
      { time: 200, open: 12, high: 18, low: 11, close: 15, volume: 150 },
    ];
    const ha = toHeikinAshi(raw);
    expect(ha).toHaveLength(2);

    // Candle 0: close=(10+14+8+12)/4=11, open=(10+12)/2=11, high=max(14,11,11)=14, low=min(8,11,11)=8
    expect(ha[0]).toEqual({ time: 100, open: 11, high: 14, low: 8, close: 11, volume: 100 });

    // Candle 1: close=(12+18+11+15)/4=14, open=(11+11)/2=11, high=max(18,11,14)=18, low=min(11,11,14)=11
    expect(ha[1]).toEqual({ time: 200, open: 11, high: 18, low: 11, close: 14, volume: 150 });
  });

  it('sorts descending input and deduplicates identical timestamps', () => {
    const raw: OhlcCandle[] = [
      { time: 300, open: 20, high: 22, low: 19, close: 21 },
      { time: 100, open: 10, high: 12, low: 9, close: 11 },
      { time: 100, open: 10, high: 14, low: 8, close: 12 },
    ];
    const ha = toHeikinAshi(raw);
    expect(ha.map((c) => c.time)).toEqual([100, 300]);
    expect(ha[0].close).toBeCloseTo(11, 10);
  });

  it('updates developing candle in place without drifting prior candles', () => {
    const initial = toHeikinAshi([
      { time: 100, open: 10, high: 14, low: 8, close: 12 },
      { time: 200, open: 12, high: 16, low: 11, close: 13 },
    ]);
    const tick1 = updateLiveHeikinAshi(initial, { time: 200, open: 12, high: 20, low: 11, close: 19 });
    expect(tick1.isNewBucket).toBe(false);
    expect(tick1.nextHistory).toHaveLength(2);
    expect(tick1.nextHistory[0]).toEqual(initial[0]);
    // open stays pinned to (prev.open + prev.close) / 2 = 11
    expect(tick1.candle.open).toBeCloseTo(11, 10);
    expect(tick1.candle.close).toBeCloseTo((12 + 20 + 11 + 19) / 4, 10);
    expect(tick1.candle.high).toBe(20);

    // Tick 2 moves back down — must still use initial[0], NOT tick1
    const tick2 = updateLiveHeikinAshi(tick1.nextHistory, { time: 200, open: 12, high: 20, low: 10, close: 11 });
    expect(tick2.candle.open).toBeCloseTo(11, 10);
    expect(tick2.candle.close).toBeCloseTo((12 + 20 + 10 + 11) / 4, 10);
    expect(tick2.candle.low).toBe(10);
  });

  it('appends cleanly when rolling into a new candle bucket and ignores stale ticks', () => {
    const initial = toHeikinAshi([{ time: 100, open: 10, high: 14, low: 8, close: 12 }]);
    const rolled = updateLiveHeikinAshi(initial, { time: 200, open: 12, high: 16, low: 12, close: 16 });
    expect(rolled.isNewBucket).toBe(true);
    expect(rolled.nextHistory).toHaveLength(2);
    expect(rolled.candle.open).toBeCloseTo((initial[0].open + initial[0].close) / 2, 10);

    const stale = updateLiveHeikinAshi(rolled.nextHistory, { time: 100, open: 1, high: 2, low: 1, close: 2 });
    expect(stale.isNewBucket).toBe(false);
    expect(stale.nextHistory).toEqual(rolled.nextHistory);
  });

  it('aligns UTC candle buckets for all 6 timeframes', () => {
    // 2026-12-19T18:34:12Z (Saturday)
    const ms = Date.UTC(2026, 11, 19, 18, 34, 12);
    expect(getCandleBucketSec(ms, '1M')).toBe(Date.UTC(2026, 11, 1) / 1000);
    expect(getCandleBucketSec(ms, '1w')).toBe(Date.UTC(2026, 11, 14) / 1000); // Monday
    expect(getCandleBucketSec(ms, '1d')).toBe(Date.UTC(2026, 11, 19) / 1000);
    expect(getCandleBucketSec(ms, '6h')).toBe(Date.UTC(2026, 11, 19, 18, 0, 0) / 1000);
    expect(getCandleBucketSec(ms, '1h')).toBe(Date.UTC(2026, 11, 19, 18, 0, 0) / 1000);
    expect(getCandleBucketSec(ms, '3m')).toBe(Date.UTC(2026, 11, 19, 18, 33, 0) / 1000);
  });

  it('orders timeframes strictly small to big: 3M, 1H, 6H, Day, Week, Month', () => {
    expect(TIMEFRAMES.map((t) => t.id)).toEqual(['3m', '1h', '6h', '1d', '1w', '1M']);
    expect(TIMEFRAMES.map((t) => t.label)).toEqual(['3M', '1H', '6H', 'Day', 'Week', 'Month']);
  });

  it('(d) computes exact UTC candle close countdown and rolls over at boundary', () => {
    // 2026-12-19T18:34:12Z (Saturday)
    const now = Date.UTC(2026, 11, 19, 18, 34, 12);

    expect(getCandleCloseMs(now, '3m')).toBe(Date.UTC(2026, 11, 19, 18, 36, 0));
    expect(formatCandleCountdown(getCandleCloseMs(now, '3m') - now)).toBe('01:48');

    expect(getCandleCloseMs(now, '1h')).toBe(Date.UTC(2026, 11, 19, 19, 0, 0));
    expect(formatCandleCountdown(getCandleCloseMs(now, '1h') - now)).toBe('25:48');

    expect(getCandleCloseMs(now, '6h')).toBe(Date.UTC(2026, 11, 20, 0, 0, 0));
    expect(formatCandleCountdown(getCandleCloseMs(now, '6h') - now)).toBe('05:25:48');

    expect(getCandleCloseMs(now, '1d')).toBe(Date.UTC(2026, 11, 20, 0, 0, 0));
    expect(formatCandleCountdown(getCandleCloseMs(now, '1d') - now)).toBe('05:25:48');

    // Monday 2026-12-21T00:00:00Z
    expect(getCandleCloseMs(now, '1w')).toBe(Date.UTC(2026, 11, 21, 0, 0, 0));
    expect(formatCandleCountdown(getCandleCloseMs(now, '1w') - now)).toBe('1d 05:25:48');

    // 2027-01-01T00:00:00Z
    expect(getCandleCloseMs(now, '1M')).toBe(Date.UTC(2027, 0, 1, 0, 0, 0));
    expect(formatCandleCountdown(getCandleCloseMs(now, '1M') - now)).toBe('12d 05:25:48');

    // Boundary rollover: at 18:36:00Z, 3m resets to 18:39:00Z (03:00)
    const boundary = Date.UTC(2026, 11, 19, 18, 36, 0);
    expect(getCandleCloseMs(boundary, '3m')).toBe(Date.UTC(2026, 11, 19, 18, 39, 0));
    expect(formatCandleCountdown(getCandleCloseMs(boundary, '3m') - boundary)).toBe('03:00');
  });

  it('(a) gap guard seeds fresh HA segment when live candle is >1 interval after history', () => {
    const t0 = Date.UTC(2026, 11, 28, 6, 18, 0) / 1000;
    const history = toHeikinAshi([
      // haOpen = 42.54, haClose = (42.50+42.60+42.48+42.58)/4 = 42.54
      { time: t0, open: 42.5, high: 42.6, low: 42.48, close: 42.58 },
    ]);
    expect(history[0].close).toBeCloseTo(42.54, 6);

    // 120 intervals (6 hours) later on 3m
    const tGap = t0 + 120 * 180;
    const live = { time: tGap, open: 41.28, high: 41.35, low: 41.22, close: 41.35 };
    const res = updateLiveHeikinAshi(history, live, '3m');

    expect(res.isNewBucket).toBe(true);
    expect(res.isGapSeed).toBe(true);
    expect(res.gapStartedAtSec).toBe(tGap);
    // Derived ONLY from live candle: haOpen = (41.28 + 41.35)/2 = 41.315, haClose = 41.30
    expect(res.candle.open).toBeCloseTo((41.28 + 41.35) / 2, 6);
    expect(res.candle.close).toBeCloseTo(41.3, 6);
    expect(res.candle.high).toBe(41.35);
    expect(res.candle.low).toBe(41.22);
    // Must NOT span the gap back toward 42.54
    expect(res.candle.high).toBeLessThan(42.0);

    // Second intra-candle tick in the same post-gap bucket must stay isolated from t0
    const resTick2 = updateLiveHeikinAshi(
      res.nextHistory,
      { time: tGap, open: 41.28, high: 41.38, low: 41.2, close: 41.32 },
      '3m'
    );
    expect(resTick2.isNewBucket).toBe(false);
    expect(resTick2.isGapSeed).toBe(true);
    expect(resTick2.candle.open).toBeCloseTo((41.28 + 41.32) / 2, 6);
    expect(resTick2.candle.high).toBe(41.38);
  });

  it('(b) no-gap candle exactly one interval later chains normally', () => {
    const t0 = Date.UTC(2026, 11, 28, 6, 18, 0) / 1000;
    const history = toHeikinAshi([
      { time: t0, open: 42.0, high: 43.0, low: 41.8, close: 42.8 },
    ]);
    const tNext = t0 + 180; // exactly one 3m interval
    const res = updateLiveHeikinAshi(
      history,
      { time: tNext, open: 42.8, high: 43.2, low: 42.6, close: 43.0 },
      '3m'
    );
    expect(res.isNewBucket).toBe(true);
    expect(res.isGapSeed).toBe(false);
    expect(res.gapStartedAtSec).toBeNull();
    expect(res.candle.open).toBeCloseTo((history[0].open + history[0].close) / 2, 6);

    // Calendar-month adjacency check for 1M
    const nov = Date.UTC(2026, 10, 1) / 1000;
    const dec = Date.UTC(2026, 11, 1) / 1000;
    const oct = Date.UTC(2026, 9, 1) / 1000;
    expect(isMoreThanOneIntervalAfter(nov, dec, '1M')).toBe(false);
    expect(isMoreThanOneIntervalAfter(oct, dec, '1M')).toBe(true);
  });

  it('(c) two consecutive post-gap live candles chain to each other within the new segment', () => {
    const t0 = Date.UTC(2026, 11, 28, 6, 18, 0) / 1000;
    const history = toHeikinAshi([
      { time: t0, open: 42.5, high: 42.6, low: 42.48, close: 42.58 },
    ]);

    const tGap1 = t0 + 150 * 180;
    const seg1 = updateLiveHeikinAshi(
      history,
      { time: tGap1, open: 41.2, high: 41.4, low: 41.1, close: 41.3 },
      '3m'
    );
    expect(seg1.isGapSeed).toBe(true);

    const tGap2 = tGap1 + 180; // consecutive candle inside post-gap segment
    const seg2 = updateLiveHeikinAshi(
      seg1.nextHistory,
      { time: tGap2, open: 41.3, high: 41.5, low: 41.25, close: 41.45 },
      '3m'
    );
    expect(seg2.isNewBucket).toBe(true);
    expect(seg2.isGapSeed).toBe(false);
    expect(seg2.gapStartedAtSec).toBeNull();
    // Chains cleanly from seg1.candle, NOT from t0
    expect(seg2.candle.open).toBeCloseTo((seg1.candle.open + seg1.candle.close) / 2, 6);
    expect(seg2.candle.close).toBeCloseTo((41.3 + 41.5 + 41.25 + 41.45) / 4, 6);
  });
});
