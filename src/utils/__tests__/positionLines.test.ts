import { describe, expect, it } from 'vitest';
import type { PositionView } from '../../engine/types';
import { buildPositionPriceLines } from '../positionLines';

function makePos(overrides: Partial<PositionView>): PositionView {
  return {
    id: 'pos-1',
    bookId: 'book-1',
    symbol: 'LTCUSDT',
    side: 'long',
    mode: 'isolated',
    qty: '2.00000000',
    entryPrice: '40.00000000',
    leverage: 10,
    margin: '8.00000000',
    openedAt: 1,
    updatedAt: 1,
    markPrice: '40.00000000',
    notional: '80.00000000',
    maintenanceMargin: '0.40000000',
    uPnL: '0.00000000',
    roePct: '0.00',
    liqPrice: '36.18090452',
    ...overrides,
  };
}

describe('buildPositionPriceLines', () => {
  it('returns empty array when no positions exist or none match selected symbol', () => {
    expect(buildPositionPriceLines([], 'LTCUSDT', 3)).toEqual([]);
    expect(
      buildPositionPriceLines([makePos({ symbol: 'BTCUSDT' })], 'LTCUSDT', 3)
    ).toEqual([]);
  });

  it('emits solid entry and dashed Liq lines per position with side colors (never gold)', () => {
    const lines = buildPositionPriceLines([makePos({})], 'LTCUSDT', 3);
    expect(lines).toHaveLength(2);

    expect(lines[0]).toEqual({
      id: 'pos-1:entry',
      positionId: 'pos-1',
      kind: 'entry',
      side: 'long',
      price: 40,
      color: '#0ecb81',
      lineStyle: 'solid',
      title: 'LONG 2.000',
    });

    expect(lines[1]).toEqual({
      id: 'pos-1:liq',
      positionId: 'pos-1',
      kind: 'liq',
      side: 'long',
      price: 36.18090452,
      color: '#0ecb81',
      lineStyle: 'dashed',
      title: 'Liq',
    });
  });

  it('skips Liq line when cross/1x liquidation price is null or non-finite', () => {
    const crossNull = makePos({ id: 'p-cross', mode: 'cross', liqPrice: null });
    const crossNaN = makePos({ id: 'p-nan', mode: 'cross', liqPrice: 'NaN' });
    const crossZero = makePos({ id: 'p-zero', mode: 'isolated', liqPrice: '0.00000000' });

    const lines = buildPositionPriceLines([crossNull, crossNaN, crossZero], 'LTCUSDT', 3);
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.kind === 'entry')).toBe(true);
  });

  it('includes finite cross liq line and keeps Hedge Mode LONG + SHORT + Isolated + Cross rows separate', () => {
    const positions: PositionView[] = [
      makePos({ id: 'iso-long', side: 'long', mode: 'isolated', qty: '2', entryPrice: '40', liqPrice: '36.18' }),
      makePos({ id: 'iso-short', side: 'short', mode: 'isolated', qty: '1.5', entryPrice: '41', liqPrice: '44.88' }),
      makePos({ id: 'cross-long', side: 'long', mode: 'cross', qty: '5', entryPrice: '39.5', liqPrice: null }),
      makePos({ id: 'cross-short', side: 'short', mode: 'cross', qty: '3', entryPrice: '42', liqPrice: '52.1' }),
      makePos({ id: 'other-sym', symbol: 'ETHUSDT', side: 'long', mode: 'isolated', qty: '1', entryPrice: '2000', liqPrice: '1800' }),
    ];

    const lines = buildPositionPriceLines(positions, 'LTCUSDT', 3);
    // iso-long (2) + iso-short (2) + cross-long (1, no liq) + cross-short (2, finite liq) = 7 lines
    expect(lines).toHaveLength(7);

    expect(lines.filter((l) => l.side === 'long').every((l) => l.color === '#0ecb81')).toBe(true);
    expect(lines.filter((l) => l.side === 'short').every((l) => l.color === '#f6465d')).toBe(true);

    expect(lines.map((l) => l.id)).toEqual([
      'iso-long:entry',
      'iso-long:liq',
      'iso-short:entry',
      'iso-short:liq',
      'cross-long:entry',
      'cross-short:entry',
      'cross-short:liq',
    ]);
  });

  it('emits dotted TP and SL lines in the position side color when attached', () => {
    const pos = makePos({
      id: 'with-tpsl',
      side: 'long',
      tpSl: { takeProfitPrice: '45.00000000', stopLossPrice: '38.00000000', closePct: 100 },
    });
    const lines = buildPositionPriceLines([pos], 'LTCUSDT', 3);
    expect(lines).toHaveLength(4);
    expect(lines[2]).toEqual({
      id: 'with-tpsl:tp',
      positionId: 'with-tpsl',
      kind: 'tp',
      side: 'long',
      price: 45,
      color: '#0ecb81',
      lineStyle: 'dotted',
      title: 'TP',
    });
    expect(lines[3]).toEqual({
      id: 'with-tpsl:sl',
      positionId: 'with-tpsl',
      kind: 'sl',
      side: 'long',
      price: 38,
      color: '#0ecb81',
      lineStyle: 'dotted',
      title: 'SL',
    });
  });
});
