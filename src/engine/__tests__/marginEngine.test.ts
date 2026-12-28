import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { getInstrument, type InstrumentConfig } from '../../config/instruments';
import {
  adjustLeverage,
  adjustPositionMargin,
  cancelLimitOrder,
  closePosition,
  createBook,
  getBookSummary,
  getPositionViews,
  openMarketOrder,
  placeLimitOrder,
  processMarkPrices,
} from '../engine';
import {
  calcInitialMargin,
  calcIsolatedLiqPrice,
  calcLeverageChangePreview,
  calcMaintenanceMargin,
  calcUnrealizedPnL,
  fmt8,
} from '../math';
import type { BookState } from '../types';

const LTC = getInstrument('LTCUSDT')!;
const BTC = getInstrument('BTCUSDT')!;
const MOCK_STOCK_10X: InstrumentConfig = {
  symbol: 'NVDAUSDT',
  baseAsset: 'NVDA',
  quoteAsset: 'USDT',
  assetClass: 'stock',
  minLeverage: 1,
  maxLeverage: 10,
  pricePrecision: 2,
  qtyPrecision: 2,
  minOrderQty: 0.1,
  enabled: true,
};

const INSTRUMENTS_MAP: Record<string, InstrumentConfig> = {
  LTCUSDT: LTC,
  BTCUSDT: BTC,
  NVDAUSDT: MOCK_STOCK_10X,
};

function assertExactInvariant(book: BookState, markPrices: Record<string, string | number> = {}) {
  const s = getBookSummary(book, markPrices);
  const sum = new Decimal(s.availableBalance)
    .plus(s.lockedIsolated)
    .plus(s.reservedCross)
    .plus(s.reservedOrders);
  expect(sum.toFixed(8)).toBe(s.walletBalance);
  expect(new Decimal(s.availableBalance).gte(0)).toBe(true);
  expect(new Decimal(s.walletBalance).gte(0)).toBe(true);
}

describe('WAR COVE Margin Engine — Required Math & Risk Tests', () => {
  it('(1) lowering leverage adds exact required margin and pushes isolated liquidation price away', () => {
    let book = createBook('b1', 'TestBook', 'human');
    // Open isolated LONG 10 LTC @ 100, 10x -> notional=1000, IM=100
    const opened = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    book = opened.book;
    assertExactInvariant(book, { LTCUSDT: '100' });

    const beforeView = getPositionViews(book, { LTCUSDT: '100' })[0];
    const beforeLiq = new Decimal(beforeView.liqPrice!);
    // Expected: (1000 - 100) / (10 * 0.995) = 90.45226131
    expect(beforeLiq.toFixed(6)).toBe('90.452261');

    // Lower 10x -> 5x -> new IM = 200, delta = +100 pulled from availableBalance
    const adj = adjustLeverage(book, opened.value.id, 5, '100', LTC);
    expect(adj.ok).toBe(true);
    if (!adj.ok) return;
    book = adj.book;

    expect(adj.value.marginDelta).toBe('100.00000000');
    expect(adj.value.newMargin).toBe('200.00000000');

    const summary = getBookSummary(book, { LTCUSDT: '100' });
    expect(summary.availableBalance).toBe('9800.00000000');
    expect(summary.lockedIsolated).toBe('200.00000000');
    assertExactInvariant(book, { LTCUSDT: '100' });

    const afterView = getPositionViews(book, { LTCUSDT: '100' })[0];
    const afterLiq = new Decimal(afterView.liqPrice!);
    // Expected: (1000 - 200) / (10 * 0.995) = 80.40201005
    expect(afterLiq.toFixed(6)).toBe('80.402010');
    // Moved away by exactly 100 / (10 * 0.995) = 10.05025126
    expect(beforeLiq.minus(afterLiq).toFixed(6)).toBe('10.050251');

    // Also verify lowering leverage on CROSS moves initialMargin reservation from availableBalance
    let crossBook = createBook('b1c', 'CrossBook', 'human');
    const cOpen = openMarketOrder(
      crossBook,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '10', price: '100', leverage: 20 },
      LTC
    );
    expect(cOpen.ok).toBe(true);
    if (!cOpen.ok) return;
    crossBook = cOpen.book;
    expect(getBookSummary(crossBook, { LTCUSDT: '100' }).availableBalance).toBe('9950.00000000');

    const cAdj = adjustLeverage(crossBook, cOpen.value.id, 10, '100', LTC, { LTCUSDT: '100' });
    expect(cAdj.ok).toBe(true);
    if (!cAdj.ok) return;
    crossBook = cAdj.book;
    expect(cAdj.value.marginDelta).toBe('50.00000000');
    const cSummary = getBookSummary(crossBook, { LTCUSDT: '100' });
    expect(cSummary.reservedCross).toBe('100.00000000');
    expect(cSummary.availableBalance).toBe('9900.00000000');
    // Shared cross equity remains untouched
    expect(cSummary.crossEquity).toBe('10000.00000000');
    assertExactInvariant(crossBook, { LTCUSDT: '100' });
  });

  it('(2) raising leverage releases exact freed margin back to available balance and moves isolated liq closer', () => {
    let book = createBook('b2', 'RaiseBook', 'human');
    // Open isolated SHORT 10 LTC @ 100, 5x -> IM = 200
    const opened = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'short', mode: 'isolated', qty: '10', price: '100', leverage: 5 },
      LTC
    );
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    book = opened.book;

    const beforeLiq = new Decimal(getPositionViews(book, { LTCUSDT: '100' })[0].liqPrice!);
    // Short liq: (1000 + 200) / (10 * 1.005) = 119.40298507
    expect(beforeLiq.toFixed(6)).toBe('119.402985');

    // Raise 5x -> 20x -> IM = 50, releases 150 back to availableBalance
    const adj = adjustLeverage(book, opened.value.id, 20, '100', LTC);
    expect(adj.ok).toBe(true);
    if (!adj.ok) return;
    book = adj.book;

    expect(adj.value.marginDelta).toBe('-150.00000000');
    expect(getBookSummary(book, { LTCUSDT: '100' }).availableBalance).toBe('9950.00000000');
    expect(getBookSummary(book, { LTCUSDT: '100' }).lockedIsolated).toBe('50.00000000');

    const afterLiq = new Decimal(getPositionViews(book, { LTCUSDT: '100' })[0].liqPrice!);
    // Short liq: (1000 + 50) / (10 * 1.005) = 104.47761194
    expect(afterLiq.toFixed(6)).toBe('104.477612');
    expect(afterLiq.lt(beforeLiq)).toBe(true);
    assertExactInvariant(book, { LTCUSDT: '100' });

    // Underwater isolated safety guard: price moved up against SHORT to 105 (uPnL = -50)
    // Raising 20x -> 50x sets newIM = 20 -> 20 + (-50) = -30 <= MM (5.25) -> MUST REJECT!
    const badRaise = adjustLeverage(book, opened.value.id, 50, '105', LTC);
    expect(badRaise.ok).toBe(false);
    if (!badRaise.ok) expect(badRaise.code).toBe('LIQUIDATION_RISK');
    expect(badRaise.book).toBe(book); // exact same untouched state
  });

  it('(3) rejects leverage lowering exceeding available balance with position and balances unchanged', () => {
    let book = createBook('b3', 'RejectBook', 'human');
    // Open 1000 LTC @ 100 at 10x -> notional = 100,000, IM = 10,000 (entire book used, 0 available)
    const opened = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '1000', price: '100', leverage: 10 },
      LTC
    );
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    book = opened.book;
    expect(getBookSummary(book, { LTCUSDT: '100' }).availableBalance).toBe('0.00000000');

    // Attempt to lower 10x -> 9x (needs +1,111.11 USDT more margin) -> MUST REJECT
    const rejected = adjustLeverage(book, opened.value.id, 9, '100', LTC);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.code).toBe('INSUFFICIENT_BALANCE');

    expect(rejected.book.positions[0]).toEqual(book.positions[0]);
    expect(rejected.book.walletBalance).toBe('10000.00000000');
    expect(getBookSummary(rejected.book, { LTCUSDT: '100' }).availableBalance).toBe('0.00000000');
    assertExactInvariant(rejected.book, { LTCUSDT: '100' });
  });

  it('(4) isolated liquidation loses ONLY its assigned margin; other positions and balance untouched', () => {
    let book = createBook('b4', 'IsoLiqBook', 'human');
    // Position A: Isolated LTC Long 100 @ 100, 10x -> IM = 1000, liq ≈ 90.452261
    const posA = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '100', price: '100', leverage: 10 },
      LTC
    );
    expect(posA.ok).toBe(true);
    if (!posA.ok) return;
    book = posA.book;

    // Position B: Isolated BTC Long 0.1 @ 50000, 10x -> IM = 500
    const posB = openMarketOrder(
      book,
      { symbol: 'BTCUSDT', side: 'long', mode: 'isolated', qty: '0.1', price: '50000', leverage: 10 },
      BTC
    );
    expect(posB.ok).toBe(true);
    if (!posB.ok) return;
    book = posB.book;

    // Position C: Cross BTC Short 0.05 @ 50000, 10x -> IM = 250
    const posC = openMarketOrder(
      book,
      { symbol: 'BTCUSDT', side: 'short', mode: 'cross', qty: '0.05', price: '50000', leverage: 10 },
      BTC
    );
    expect(posC.ok).toBe(true);
    if (!posC.ok) return;
    book = posC.book;

    const beforeSummary = getBookSummary(book, { LTCUSDT: '100', BTCUSDT: '50000' });
    expect(beforeSummary.availableBalance).toBe('8250.00000000');

    // Crash LTC to 90.00 (below iso liq 90.452261), keep BTC at 50000
    const ticked = processMarkPrices(book, { LTCUSDT: '90', BTCUSDT: '50000' }, INSTRUMENTS_MAP);
    expect(ticked.liquidatedIsolatedIds).toEqual([posA.value.id]);
    expect(ticked.liquidatedCrossIds).toEqual([]);
    book = ticked.book;

    const afterSummary = getBookSummary(book, { LTCUSDT: '90', BTCUSDT: '50000' });
    // Wallet lost EXACTLY posA's 1000 USDT assigned margin
    expect(afterSummary.walletBalance).toBe('9000.00000000');
    expect(book.realizedPnL).toBe('-1000.00000000');
    // availableBalance untouched!
    expect(afterSummary.availableBalance).toBe('8250.00000000');
    // Pos B and Pos C completely untouched
    expect(book.positions).toHaveLength(2);
    expect(book.positions.find((p) => p.id === posB.value.id)).toEqual(posB.value);
    expect(book.positions.find((p) => p.id === posC.value.id)).toEqual(posC.value);
    assertExactInvariant(book, { LTCUSDT: '90', BTCUSDT: '50000' });
  });

  it('(5) cross liquidation uses shared balance, liquidates all cross positions together, protects isolated, and prevents negative balance', () => {
    let book = createBook('b5', 'CrossLiqBook', 'human');

    // Keep 2000 USDT walled off in an Isolated BTC position (must survive cross blowout!)
    const iso = openMarketOrder(
      book,
      { symbol: 'BTCUSDT', side: 'long', mode: 'isolated', qty: '0.4', price: '50000', leverage: 10 },
      BTC
    );
    expect(iso.ok).toBe(true);
    if (!iso.ok) return;
    book = iso.book;
    // crossWallet is now 8000 USDT

    // Cross LTC Long 1000 @ 100 (100k notional) 50x -> IM = 2000
    const cross1 = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '1000', price: '100', leverage: 50 },
      LTC
    );
    expect(cross1.ok).toBe(true);
    if (!cross1.ok) return;
    book = cross1.book;

    // Cross BTC Long 0.2 @ 50000 (10k notional) 50x -> IM = 200
    const cross2 = openMarketOrder(
      book,
      { symbol: 'BTCUSDT', side: 'long', mode: 'cross', qty: '0.2', price: '50000', leverage: 50 },
      BTC
    );
    expect(cross2.ok).toBe(true);
    if (!cross2.ok) return;
    book = cross2.book;

    // Verify displayed per-position cross liquidation price for LTC:
    // otherEquity = crossWallet (8000) + BTC uPnL (0) - BTC MM (0.005 * 10000 = 50) = 7950
    // liq_LTC = (100000 - 7950) / (1000 * 0.995) = 92.51256281...
    const ltcView = getPositionViews(book, { LTCUSDT: '100', BTCUSDT: '50000' }).find(
      (p) => p.id === cross1.value.id
    )!;
    expect(new Decimal(ltcView.liqPrice!).toFixed(6)).toBe('92.512563');

    // Above liq (92.60) -> NO cross liquidation
    const safeTick = processMarkPrices(book, { LTCUSDT: '92.60', BTCUSDT: '50000' }, INSTRUMENTS_MAP);
    expect(safeTick.liquidatedCrossIds).toHaveLength(0);

    // At 92.50 -> crossEquity <= totalCrossMM -> BOTH cross positions liquidate together!
    const liqTick = processMarkPrices(book, { LTCUSDT: '92.50', BTCUSDT: '50000' }, INSTRUMENTS_MAP);
    expect(liqTick.liquidatedCrossIds).toHaveLength(2);
    expect(liqTick.liquidatedIsolatedIds).toHaveLength(0);
    const afterBook = liqTick.book;

    // Isolated position MUST remain completely intact
    expect(afterBook.positions).toHaveLength(1);
    expect(afterBook.positions[0].id).toBe(iso.value.id);
    // Remaining loss = 7500 -> wallet = 10000 - 7500 = 2500, available = 500
    const afterSummary = getBookSummary(afterBook, { LTCUSDT: '92.50', BTCUSDT: '50000' });
    expect(afterSummary.walletBalance).toBe('2500.00000000');
    expect(afterSummary.availableBalance).toBe('500.00000000');
    assertExactInvariant(afterBook, { LTCUSDT: '92.50', BTCUSDT: '50000' });

    // Also test extreme gap-down below bankruptcy (LTC drops straight to 50 -> raw loss = 50,000 > 8,000 crossWallet)
    const gapTick = processMarkPrices(book, { LTCUSDT: '50', BTCUSDT: '50000' }, INSTRUMENTS_MAP);
    expect(gapTick.liquidatedCrossIds).toHaveLength(2);
    const gapSummary = getBookSummary(gapTick.book, { LTCUSDT: '50', BTCUSDT: '50000' });
    // Loss clamped strictly to 8000 crossWallet; isolated 2000 untouched; availableBalance = 0 (never negative)
    expect(gapSummary.walletBalance).toBe('2000.00000000');
    expect(gapSummary.availableBalance).toBe('0.00000000');
    expect(gapTick.book.liquidationDeficit).toBe('42000.00000000');
    assertExactInvariant(gapTick.book, { LTCUSDT: '50', BTCUSDT: '50000' });
  });

  it('(6) opening + adjusting leverage + fully closing at same price returns exact 10,000.00000000 USDT', () => {
    const cases: Array<{ side: 'long' | 'short'; mode: 'isolated' | 'cross'; startLev: number; midLev: number }> = [
      { side: 'long', mode: 'isolated', startLev: 3, midLev: 7 }, // non-terminating decimal divisions!
      { side: 'short', mode: 'isolated', startLev: 10, midLev: 25 },
      { side: 'long', mode: 'cross', startLev: 50, midLev: 11 },
      { side: 'short', mode: 'cross', startLev: 17, midLev: 3 },
    ];

    for (const c of cases) {
      let book = createBook('rt', 'RoundTrip', 'human');
      const open = openMarketOrder(
        book,
        { symbol: 'LTCUSDT', side: c.side, mode: c.mode, qty: '13.333', price: '43.21', leverage: c.startLev },
        LTC
      );
      expect(open.ok).toBe(true);
      if (!open.ok) return;
      book = open.book;
      assertExactInvariant(book, { LTCUSDT: '43.21' });

      const adj = adjustLeverage(book, open.value.id, c.midLev, '43.21', LTC);
      expect(adj.ok).toBe(true);
      if (!adj.ok) return;
      book = adj.book;
      assertExactInvariant(book, { LTCUSDT: '43.21' });

      const closed = closePosition(book, open.value.id, '43.21');
      expect(closed.ok).toBe(true);
      if (!closed.ok) return;
      book = closed.book;

      const summary = getBookSummary(book, { LTCUSDT: '43.21' });
      expect(summary.walletBalance).toBe('10000.00000000');
      expect(summary.availableBalance).toBe('10000.00000000');
      expect(summary.lockedIsolated).toBe('0.00000000');
      expect(summary.reservedCross).toBe('0.00000000');
      expect(book.realizedPnL).toBe('0.00000000');
    }
  });

  it('(e) enforces per-instrument maxLeverage cap (100x crypto in both modes, 101x rejected; 10x mock stock, 11x rejected)', () => {
    for (const mode of ['isolated', 'cross'] as const) {
      const book = createBook(`cap-${mode}`, 'CapBook', 'human');
      const okCrypto = openMarketOrder(
        book,
        { symbol: 'LTCUSDT', side: 'long', mode, qty: '1', price: '100', leverage: 100 },
        LTC
      );
      expect(okCrypto.ok).toBe(true);
      if (okCrypto.ok) {
        expect(okCrypto.value.leverage).toBe(100);
        expect(okCrypto.value.margin).toBe('1.00000000');
        // Raising open position to 101x must fail
        const badAdj = adjustLeverage(okCrypto.book, okCrypto.value.id, 101, '100', LTC);
        expect(badAdj.ok).toBe(false);
        if (!badAdj.ok) expect(badAdj.code).toBe('INVALID_LEVERAGE');
      }

      const badCrypto = openMarketOrder(
        book,
        { symbol: 'LTCUSDT', side: 'long', mode, qty: '1', price: '100', leverage: 101 },
        LTC
      );
      expect(badCrypto.ok).toBe(false);
      if (!badCrypto.ok) expect(badCrypto.code).toBe('INVALID_LEVERAGE');
    }

    const stockBook = createBook('cap-stock', 'StockBook', 'human');
    const badStock = openMarketOrder(
      stockBook,
      { symbol: 'NVDAUSDT', side: 'long', mode: 'isolated', qty: '1', price: '100', leverage: 11 },
      MOCK_STOCK_10X
    );
    expect(badStock.ok).toBe(false);
    if (!badStock.ok) expect(badStock.code).toBe('INVALID_LEVERAGE');

    const okStock = openMarketOrder(
      stockBook,
      { symbol: 'NVDAUSDT', side: 'long', mode: 'isolated', qty: '1', price: '100', leverage: 10 },
      MOCK_STOCK_10X
    );
    expect(okStock.ok).toBe(true);
  });

  it('(b) isolated manual add/reduce margin keeps qty, entry, and leverage unchanged, enforces MM floor, and blocks cross', () => {
    let book = createBook('iso-m', 'IsoMarginBook', 'human');
    const open = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(open.ok).toBe(true);
    if (!open.ok) return;
    book = open.book;
    const posId = open.value.id;

    // Add +100 USDT -> margin 100 -> 200, avail 9900 -> 9800, liq 90.452261 -> 80.402010
    const added = adjustPositionMargin(book, posId, '100', '100');
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    book = added.book;
    expect(book.positions[0].qty).toBe('10.00000000');
    expect(book.positions[0].entryPrice).toBe('100.00000000');
    expect(book.positions[0].leverage).toBe(10); // Bitunix: unchanged
    expect(book.positions[0].margin).toBe('200.00000000');
    expect(new Decimal(added.value.oldLiqPrice!).toFixed(6)).toBe('90.452261');
    expect(new Decimal(added.value.newLiqPrice!).toFixed(6)).toBe('80.402010');
    expect(getBookSummary(book, { LTCUSDT: '100' }).availableBalance).toBe('9800.00000000');
    assertExactInvariant(book, { LTCUSDT: '100' });

    // Reduce -50 USDT -> margin 200 -> 150, avail 9800 -> 9850, liq 80.402010 -> 85.427136
    const reduced = adjustPositionMargin(book, posId, '-50', '100');
    expect(reduced.ok).toBe(true);
    if (!reduced.ok) return;
    book = reduced.book;
    expect(book.positions[0].margin).toBe('150.00000000');
    expect(new Decimal(reduced.value.newLiqPrice!).toFixed(6)).toBe('85.427136');
    expect(getBookSummary(book, { LTCUSDT: '100' }).availableBalance).toBe('9850.00000000');
    assertExactInvariant(book, { LTCUSDT: '100' });

    // Later leverage change 10x -> 5x reconciles ΔM = 200 - 150 = +50 against stored margin exactly
    const levChange = adjustLeverage(book, posId, 5, '100', LTC);
    expect(levChange.ok).toBe(true);
    if (!levChange.ok) return;
    expect(levChange.value.marginDelta).toBe('50.00000000');
    expect(levChange.value.newMargin).toBe('200.00000000');
    expect(getBookSummary(levChange.book, { LTCUSDT: '100' }).availableBalance).toBe('9800.00000000');
    assertExactInvariant(levChange.book, { LTCUSDT: '100' });

    // Reject reduce below MM (MM = 0.005 * 1000 = 5.00 -> reducing -146 leaves 4.00 < 5.00)
    const tooLow = adjustPositionMargin(book, posId, '-146', '100');
    expect(tooLow.ok).toBe(false);
    if (!tooLow.ok) expect(tooLow.code).toBe('LIQUIDATION_RISK');
    expect(tooLow.book.positions[0].margin).toBe('150.00000000');

    // Reject add > availableBalance
    const tooHigh = adjustPositionMargin(book, posId, '9900', '100');
    expect(tooHigh.ok).toBe(false);
    if (!tooHigh.ok) expect(tooHigh.code).toBe('INSUFFICIENT_BALANCE');

    // Reject on cross position
    const cOpen = openMarketOrder(
      book,
      { symbol: 'BTCUSDT', side: 'long', mode: 'cross', qty: '0.1', price: '50000', leverage: 10 },
      BTC
    );
    expect(cOpen.ok).toBe(true);
    if (!cOpen.ok) return;
    const crossAdj = adjustPositionMargin(cOpen.book, cOpen.value.id, '100', '50000');
    expect(crossAdj.ok).toBe(false);
    if (!crossAdj.ok) expect(crossAdj.code).toBe('INVALID_MODE');
  });

  it('(c) merges same-direction cross orders with new leverage recomputed margin and exact concrete cross liq fixture', () => {
    // Part 1: Astra 10x + 20x merge rule
    let book = createBook('merge-10-20', 'MergeBook', 'human');
    const o1 = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(o1.ok).toBe(true);
    if (!o1.ok) return;
    book = o1.book;
    expect(getBookSummary(book, { LTCUSDT: '100' }).availableBalance).toBe('9900.00000000');

    // Add 10 LTC @ 120 at 20x -> totalNotional=2200, qty=20, entry=110, lev=20, margin=110, delta=+10
    const o2 = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '10', price: '120', leverage: 20 },
      LTC
    );
    expect(o2.ok).toBe(true);
    if (!o2.ok) return;
    book = o2.book;
    expect(book.positions).toHaveLength(1);
    expect(book.positions[0].qty).toBe('20.00000000');
    expect(book.positions[0].entryPrice).toBe('110.00000000');
    expect(book.positions[0].leverage).toBe(20);
    expect(book.positions[0].margin).toBe('110.00000000');
    expect(getBookSummary(book, { LTCUSDT: '120' }).availableBalance).toBe('9890.00000000');
    assertExactInvariant(book, { LTCUSDT: '120' });

    // Opposite-direction short stays a separate Hedge Mode row
    const opp = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'short', mode: 'cross', qty: '5', price: '120', leverage: 10 },
      LTC
    );
    expect(opp.ok).toBe(true);
    if (!opp.ok) return;
    expect(opp.book.positions).toHaveLength(2);

    // Part 2: Concrete positive cross liquidation fixture
    // 500 LTC @ 100 (10x -> margin 5000, avail 5000, liq 80.40201005)
    // + 500 LTC @ 120 (20x -> qty 1000, entry 110, notional 110,000, margin 5500, avail 4500)
    // Exact cross liq = (110,000 - 10,000) / (1000 * 0.995) = 100,000 / 995 = 100.50251256
    let scaleBook = createBook('scale-cross', 'ScaleCross', 'human');
    const s1 = openMarketOrder(
      scaleBook,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '500', price: '100', leverage: 10 },
      LTC
    );
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;
    scaleBook = s1.book;
    expect(getPositionViews(scaleBook, { LTCUSDT: '100' })[0].liqPrice).toBe('80.40201005');

    const s2 = openMarketOrder(
      scaleBook,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '500', price: '120', leverage: 20 },
      LTC
    );
    expect(s2.ok).toBe(true);
    if (!s2.ok) return;
    scaleBook = s2.book;
    expect(scaleBook.positions).toHaveLength(1);
    expect(scaleBook.positions[0].qty).toBe('1000.00000000');
    expect(scaleBook.positions[0].entryPrice).toBe('110.00000000');
    expect(scaleBook.positions[0].leverage).toBe(20);
    expect(scaleBook.positions[0].margin).toBe('5500.00000000');
    expect(getBookSummary(scaleBook, { LTCUSDT: '120' }).availableBalance).toBe('4500.00000000');
    expect(getPositionViews(scaleBook, { LTCUSDT: '120' })[0].liqPrice).toBe('100.50251256');
    assertExactInvariant(scaleBook, { LTCUSDT: '120' });

    // Reject merge when lower leverage requires more margin than availableBalance
    const badMerge = openMarketOrder(
      scaleBook,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '1', price: '120', leverage: 5 },
      LTC
    );
    expect(badMerge.ok).toBe(false);
    if (!badMerge.ok) expect(badMerge.code).toBe('INSUFFICIENT_BALANCE');
  });

  it('supports Hedge Mode (separate Long & Short rows, no netting), 1x long null liq, limit reserve/cancel/fill, and partial close', () => {
    let book = createBook('hm', 'HedgeBook', 'human');

    // Open Long + Short on LTCUSDT isolated — must stay 2 separate rows
    const l = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 1 },
      LTC
    );
    expect(l.ok).toBe(true);
    if (!l.ok) return;
    book = l.book;

    // 1x isolated long cannot liquidate above $0
    expect(calcIsolatedLiqPrice('long', '10', '100', '1000')).toBeNull();

    const s = openMarketOrder(
      book,
      { symbol: 'LTCUSDT', side: 'short', mode: 'isolated', qty: '10', price: '100', leverage: 10 },
      LTC
    );
    expect(s.ok).toBe(true);
    if (!s.ok) return;
    book = s.book;
    expect(book.positions).toHaveLength(2);

    // Place & cancel limit order — exact reserve/release conservation
    const lim1 = placeLimitOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '10', price: '90', leverage: 10 },
      LTC
    );
    expect(lim1.ok).toBe(true);
    if (!lim1.ok) return;
    book = lim1.book;
    expect(getBookSummary(book).reservedOrders).toBe('90.00000000');
    assertExactInvariant(book);

    const cancelled = cancelLimitOrder(book, lim1.value.id);
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    book = cancelled.book;
    expect(getBookSummary(book).reservedOrders).toBe('0.00000000');
    assertExactInvariant(book);

    // Place limit order that triggers on mark tick
    const lim2 = placeLimitOrder(
      book,
      { symbol: 'LTCUSDT', side: 'long', mode: 'cross', qty: '5', price: '95', leverage: 10 },
      LTC
    );
    expect(lim2.ok).toBe(true);
    if (!lim2.ok) return;
    book = lim2.book;

    const tick = processMarkPrices(book, { LTCUSDT: '94' }, INSTRUMENTS_MAP);
    expect(tick.filledOrderIds).toEqual([lim2.value.id]);
    book = tick.book;
    expect(book.openOrders).toHaveLength(0);
    expect(book.positions).toHaveLength(3);
    assertExactInvariant(book, { LTCUSDT: '94' });

    // Partial close 50% of short at 90 (+50 USDT realized P&L)
    const partial = closePosition(book, s.value.id, '90', '5');
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;
    book = partial.book;
    expect(partial.value.realizedPnL).toBe('50.00000000');
    expect(partial.value.releasedMargin).toBe('50.00000000');
    assertExactInvariant(book, { LTCUSDT: '90' });

    // Sanity check math helpers directly
    expect(fmt8(calcInitialMargin('2', '100', 5))).toBe('40.00000000');
    expect(fmt8(calcMaintenanceMargin('2', '100'))).toBe('1.00000000');
    expect(fmt8(calcUnrealizedPnL('long', '2', '100', '110'))).toBe('20.00000000');
    const preview = calcLeverageChangePreview(
      { symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', entryPrice: '100', leverage: 10, margin: '100.00000000' },
      5,
      '100',
      '50',
      LTC
    );
    expect(preview.allowed).toBe(false);
    expect(preview.rejectCode).toBe('INSUFFICIENT_BALANCE');
  });
});
