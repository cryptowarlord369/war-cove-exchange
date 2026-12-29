import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { getInstrument, type InstrumentConfig } from '../../config/instruments';
import {
  clearPositionTpSl,
  closePosition,
  createBook,
  getBookSummary,
  getPositionViews,
  openMarketOrder,
  partialClose,
  processMarkPrices,
  setPositionTpSl,
} from '../engine';

const LTC = getInstrument('LTCUSDT')!;
const INSTRUMENTS_MAP: Record<string, InstrumentConfig> = { LTCUSDT: LTC };

describe('Change Round 3 — Partial Close & Attached TP/SL', () => {
  it('Part B worked example: isolated LONG 10 LTC @ 100 (10x), mark 120, close 50%', () => {
    let book = createBook('p3-b', 'PartialBook', 'human');
    const opened = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    book = opened.book;
    expect(opened.value.margin).toBe('100.00000000');

    const res = partialClose(book, opened.value.id, 50, '120', LTC);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    book = res.book;

    expect(res.value.isFull).toBe(false);
    expect(res.value.closedQty).toBe('5.00000000');
    expect(res.value.realizedPnL).toBe('100.00000000');
    expect(res.value.releasedMargin).toBe('50.00000000');

    expect(book.positions).toHaveLength(1);
    const rem = getPositionViews(book, { LTCUSDT: '120' })[0];
    expect(rem.qty).toBe('5.00000000');
    expect(rem.entryPrice).toBe('100.00000000'); // never changes
    expect(rem.margin).toBe('50.00000000');
    // (500 - 50) / (5 * 0.995) = 90.4522613065... -> 90.45226131
    expect(rem.liqPrice).toBe('90.45226131');

    const summary = getBookSummary(book, { LTCUSDT: '120' });
    expect(summary.walletBalance).toBe('10100.00000000');
    expect(summary.availableBalance).toBe('10050.00000000');
  });

  it('closes in full if partial-close remainder would fall below instrument minOrderQty', () => {
    let book = createBook('p3-min', 'MinQtyBook', 'human');
    // LTC minOrderQty = 0.053 -> open 0.1 LTC, close 50% leaves 0.05 < 0.053 -> full close!
    const opened = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '0.1', price: '100', leverage: 10 },
      LTC
    );
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const res = partialClose(opened.book, opened.value.id, 50, '105', LTC);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.isFull).toBe(true);
    expect(res.book.positions).toHaveLength(0);
  });

  it('triggers TP for LONG and SHORT, SL for LONG, and clears triggered leg on partial TP', () => {
    // 1. LONG TP trigger (100%)
    let longBook = createBook('tp-l', 'LongTp', 'human');
    const lOpen = openMarketOrder(
      longBook,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(lOpen.ok).toBe(true);
    if (!lOpen.ok) return;
    const lSet = setPositionTpSl(
      lOpen.book,
      lOpen.value.id,
      { takeProfitPrice: '115', stopLossPrice: '95', closePct: 100 },
      '100'
    );
    expect(lSet.ok).toBe(true);
    if (!lSet.ok) return;
    const lTick = processMarkPrices(lSet.book, { LTCUSDT: '115' }, INSTRUMENTS_MAP);
    expect(lTick.triggeredTpSl).toHaveLength(1);
    expect(lTick.triggeredTpSl[0].kind).toBe('tp');
    expect(lTick.triggeredTpSl[0].realizedPnL).toBe('150.00000000');
    expect(lTick.book.positions).toHaveLength(0);

    // 2. SHORT TP trigger (50% partial keeps SL leg attached and clears TP leg)
    let shortBook = createBook('tp-s', 'ShortTp', 'human');
    const sOpen = openMarketOrder(
      shortBook,
      { symbol: 'LTCUSDT', side: 'short', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(sOpen.ok).toBe(true);
    if (!sOpen.ok) return;
    const sSet = setPositionTpSl(
      sOpen.book,
      sOpen.value.id,
      { takeProfitPrice: '90', stopLossPrice: '105', closePct: 50 },
      '100'
    );
    expect(sSet.ok).toBe(true);
    if (!sSet.ok) return;
    const sTick = processMarkPrices(sSet.book, { LTCUSDT: '89' }, INSTRUMENTS_MAP);
    expect(sTick.triggeredTpSl).toHaveLength(1);
    expect(sTick.triggeredTpSl[0].kind).toBe('tp');
    expect(sTick.triggeredTpSl[0].isFull).toBe(false);
    expect(sTick.book.positions).toHaveLength(1);
    expect(sTick.book.positions[0].qty).toBe('5.00000000');
    // TP cleared so it won't re-fire next tick, SL preserved!
    expect(sTick.book.positions[0].tpSl?.takeProfitPrice).toBeUndefined();
    expect(sTick.book.positions[0].tpSl?.stopLossPrice).toBe('105.00000000');

    // 3. LONG SL trigger (100%)
    let slBook = createBook('sl-l', 'LongSl', 'human');
    const slOpen = openMarketOrder(
      slBook,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(slOpen.ok).toBe(true);
    if (!slOpen.ok) return;
    const slSet = setPositionTpSl(
      slOpen.book,
      slOpen.value.id,
      { stopLossPrice: '95', closePct: 100 },
      '100'
    );
    expect(slSet.ok).toBe(true);
    if (!slSet.ok) return;
    const slTick = processMarkPrices(slSet.book, { LTCUSDT: '94' }, INSTRUMENTS_MAP);
    expect(slTick.triggeredTpSl).toHaveLength(1);
    expect(slTick.triggeredTpSl[0].kind).toBe('sl');
    expect(slTick.triggeredTpSl[0].realizedPnL).toBe('-60.00000000');
    expect(slTick.book.positions).toHaveLength(0);
  });

  it('rejects invalid TP/SL (wrong side of mark, SL beyond liquidation)', () => {
    const book = createBook('val', 'ValBook', 'human');
    const lOpen = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(lOpen.ok).toBe(true);
    if (!lOpen.ok) return;
    // Long liq ≈ 90.45226131

    const badTp = setPositionTpSl(lOpen.book, lOpen.value.id, { takeProfitPrice: '99' }, '100');
    expect(badTp.ok).toBe(false);
    if (!badTp.ok) expect(badTp.code).toBe('INVALID_TPSL');

    const badSlHigh = setPositionTpSl(lOpen.book, lOpen.value.id, { stopLossPrice: '101' }, '100');
    expect(badSlHigh.ok).toBe(false);
    if (!badSlHigh.ok) expect(badSlHigh.code).toBe('INVALID_TPSL');

    const badSlLiq = setPositionTpSl(lOpen.book, lOpen.value.id, { stopLossPrice: '90' }, '100');
    expect(badSlLiq.ok).toBe(false);
    if (!badSlLiq.ok) expect(badSlLiq.code).toBe('INVALID_TPSL');

    // Mirrored SHORT validation (short liq ≈ 109.45273632)
    const sOpen = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'short', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(sOpen.ok).toBe(true);
    if (!sOpen.ok) return;
    expect(setPositionTpSl(sOpen.book, sOpen.value.id, { takeProfitPrice: '101' }, '100').ok).toBe(false);
    expect(setPositionTpSl(sOpen.book, sOpen.value.id, { stopLossPrice: '99' }, '100').ok).toBe(false);
    expect(setPositionTpSl(sOpen.book, sOpen.value.id, { stopLossPrice: '110' }, '100').ok).toBe(false);
  });

  it('preserves TP/SL on merge & manual partial close, cancels on full close/clear, and liquidation wins on gap-through', () => {
    let book = createBook('gap', 'GapBook', 'human');
    const opened = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const withTpSl = setPositionTpSl(
      opened.book,
      opened.value.id,
      { takeProfitPrice: '120', stopLossPrice: '92', closePct: 100 },
      '100'
    );
    expect(withTpSl.ok).toBe(true);
    if (!withTpSl.ok) return;
    book = withTpSl.book;

    // 1. Merge preserves TP/SL
    const merged = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '5', price: '100', leverage: 10 },
      LTC
    );
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.book.positions[0].tpSl?.takeProfitPrice).toBe('120.00000000');
    expect(merged.book.positions[0].tpSl?.stopLossPrice).toBe('92.00000000');

    // 2. Manual partial close preserves TP/SL
    const pClosed = partialClose(merged.book, merged.value.id, 50, '105', LTC);
    expect(pClosed.ok).toBe(true);
    if (!pClosed.ok) return;
    expect(pClosed.book.positions[0].tpSl?.stopLossPrice).toBe('92.00000000');

    // 3. Full close cancels TP/SL (position gone)
    const fullClosed = closePosition(pClosed.book, merged.value.id, '105');
    expect(fullClosed.ok).toBe(true);
    if (!fullClosed.ok) return;
    expect(fullClosed.book.positions).toHaveLength(0);

    // 4. Clear TP/SL explicitly
    const cleared = clearPositionTpSl(book, opened.value.id);
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.book.positions[0].tpSl).toBeUndefined();

    // 5. Liquidation-wins gap test: SL = 92, liq ≈ 90.452261, tick drops straight to 89.00!
    const gapTick = processMarkPrices(book, { LTCUSDT: '89' }, INSTRUMENTS_MAP);
    expect(gapTick.liquidatedIsolatedIds).toEqual([opened.value.id]);
    expect(gapTick.triggeredTpSl).toHaveLength(0); // liquidation won!
    expect(gapTick.book.positions).toHaveLength(0);
    expect(new Decimal(gapTick.book.walletBalance).toFixed(2)).toBe('9900.00');
  });
});
