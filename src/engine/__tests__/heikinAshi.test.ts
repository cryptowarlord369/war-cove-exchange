import { describe, expect, it } from 'vitest';
import {
  TIMEFRAMES,
  formatCandleCountdown,
  getCandleBucketSec,
  getCandleCloseMs,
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
});
