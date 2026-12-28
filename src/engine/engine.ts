import Decimal from 'decimal.js';
import { ENGINE_PARAMS, type InstrumentConfig } from '../config/instruments';
import {
  DEC_ZERO,
  calcCrossLiqPrice,
  calcInitialMargin,
  calcIsolatedLiqPrice,
  calcLeverageChangePreview,
  calcMaintenanceMargin,
  calcMarginAdjustPreview,
  calcNotional,
  calcUnrealizedPnL,
  fmt8,
  toDec,
  validateLeverage,
} from './math';
import type {
  BookState,
  BookSummary,
  EngineResult,
  LedgerEvent,
  MarginMode,
  MarkPriceMap,
  OpenOrder,
  Position,
  PositionView,
  Side,
  TradeRecord,
} from './types';

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now()}-${idCounter}`;
}

export function createBook(
  id: string,
  displayName: string,
  kind: 'ai' | 'human',
  startingBalanceUsdt: string = ENGINE_PARAMS.startingBalanceUsdt
): BookState {
  const start = fmt8(toDec(startingBalanceUsdt));
  return {
    id,
    displayName,
    kind,
    startingBalance: start,
    walletBalance: start,
    realizedPnL: fmt8(DEC_ZERO),
    liquidationDeficit: fmt8(DEC_ZERO),
    positions: [],
    openOrders: [],
    trades: [],
    ledger: [],
  };
}

function sumLockedIsolated(book: BookState): Decimal {
  return book.positions
    .filter((p) => p.mode === 'isolated')
    .reduce((acc, p) => acc.plus(toDec(p.margin)), DEC_ZERO);
}

function sumReservedCross(book: BookState): Decimal {
  return book.positions
    .filter((p) => p.mode === 'cross')
    .reduce((acc, p) => acc.plus(toDec(p.margin)), DEC_ZERO);
}

function sumReservedOrders(book: BookState): Decimal {
  return book.openOrders.reduce((acc, o) => acc.plus(toDec(o.reservedMargin)), DEC_ZERO);
}

export function getAvailableBalance(book: BookState): Decimal {
  return toDec(book.walletBalance)
    .minus(sumLockedIsolated(book))
    .minus(sumReservedCross(book))
    .minus(sumReservedOrders(book));
}

export function getCrossWallet(book: BookState): Decimal {
  return toDec(book.walletBalance)
    .minus(sumLockedIsolated(book))
    .minus(sumReservedOrders(book));
}

function getMarkFor(symbol: string, markPrices: MarkPriceMap, fallbackPrice: string): Decimal {
  const val = markPrices[symbol];
  if (val === undefined || val === null) return toDec(fallbackPrice);
  const d = toDec(val);
  return d.gt(0) ? d : toDec(fallbackPrice);
}

export function getBookSummary(book: BookState, markPrices: MarkPriceMap = {}): BookSummary {
  const wallet = toDec(book.walletBalance);
  const lockedIsolated = sumLockedIsolated(book);
  const reservedCross = sumReservedCross(book);
  const reservedOrders = sumReservedOrders(book);
  const available = wallet.minus(lockedIsolated).minus(reservedCross).minus(reservedOrders);
  const crossWallet = wallet.minus(lockedIsolated).minus(reservedOrders);

  let crossUPnL = DEC_ZERO;
  let totalCrossMM = DEC_ZERO;
  let totalUPnL = DEC_ZERO;

  for (const pos of book.positions) {
    const mark = getMarkFor(pos.symbol, markPrices, pos.entryPrice);
    const upnl = calcUnrealizedPnL(pos.side, pos.qty, pos.entryPrice, mark);
    totalUPnL = totalUPnL.plus(upnl);
    if (pos.mode === 'cross') {
      crossUPnL = crossUPnL.plus(upnl);
      totalCrossMM = totalCrossMM.plus(calcMaintenanceMargin(pos.qty, mark));
    }
  }

  const crossEquity = crossWallet.plus(crossUPnL);
  const totalEquity = wallet.plus(totalUPnL);

  return {
    walletBalance: fmt8(wallet),
    lockedIsolated: fmt8(lockedIsolated),
    reservedCross: fmt8(reservedCross),
    reservedOrders: fmt8(reservedOrders),
    availableBalance: fmt8(available),
    crossWallet: fmt8(crossWallet),
    crossUPnL: fmt8(crossUPnL),
    crossEquity: fmt8(crossEquity),
    totalCrossMM: fmt8(totalCrossMM),
    totalUPnL: fmt8(totalUPnL),
    totalEquity: fmt8(totalEquity),
    openPositionCount: book.positions.length,
    openOrderCount: book.openOrders.length,
  };
}

function getCrossOtherEquity(book: BookState, excludePositionId: string, markPrices: MarkPriceMap): Decimal {
  const crossWallet = getCrossWallet(book);
  let otherNet = DEC_ZERO;
  for (const p of book.positions) {
    if (p.mode !== 'cross' || p.id === excludePositionId) continue;
    const mark = getMarkFor(p.symbol, markPrices, p.entryPrice);
    const upnl = calcUnrealizedPnL(p.side, p.qty, p.entryPrice, mark);
    const mm = calcMaintenanceMargin(p.qty, mark);
    otherNet = otherNet.plus(upnl).minus(mm);
  }
  return crossWallet.plus(otherNet);
}

export function getPositionViews(book: BookState, markPrices: MarkPriceMap = {}): PositionView[] {
  return book.positions.map((pos) => {
    const mark = getMarkFor(pos.symbol, markPrices, pos.entryPrice);
    const notional = calcNotional(pos.qty, mark);
    const mm = calcMaintenanceMargin(pos.qty, mark);
    const uPnL = calcUnrealizedPnL(pos.side, pos.qty, pos.entryPrice, mark);
    const marginDec = toDec(pos.margin);
    const roePct = marginDec.gt(0) ? uPnL.div(marginDec).times(100) : DEC_ZERO;

    const liqDec =
      pos.mode === 'isolated'
        ? calcIsolatedLiqPrice(pos.side, pos.qty, pos.entryPrice, pos.margin)
        : calcCrossLiqPrice(
            pos.side,
            pos.qty,
            pos.entryPrice,
            getCrossOtherEquity(book, pos.id, markPrices)
          );

    return {
      ...pos,
      markPrice: fmt8(mark),
      notional: fmt8(notional),
      maintenanceMargin: fmt8(mm),
      uPnL: fmt8(uPnL),
      roePct: roePct.toFixed(2),
      liqPrice: liqDec ? fmt8(liqDec) : null,
    };
  });
}

export interface OpenOrderParams {
  symbol: string;
  side: Side;
  mode: MarginMode;
  qty: string | number;
  price: string | number;
  leverage: number;
  timestamp?: number;
}

function applyPositionEntry(
  book: BookState,
  params: {
    symbol: string;
    side: Side;
    mode: MarginMode;
    qty: Decimal;
    price: Decimal;
    leverage: number;
    reservedOrderMargin?: Decimal;
    now: number;
    fromOrderId?: string;
  }
): EngineResult<Position> {
  const { symbol, side, mode, qty, price, leverage, reservedOrderMargin, now, fromOrderId } = params;
  const available = getAvailableBalance(book);

  // Hedge Mode: merge ONLY with identical (symbol, side, mode). Never net opposite sides.
  const existingIdx = book.positions.findIndex(
    (p) => p.symbol === symbol && p.side === side && p.mode === mode
  );

  let nextPositions: Position[];
  let updatedPos: Position;
  let action: 'open' | 'add';
  let posMarginDelta: Decimal;
  let extraFromAvailable: Decimal;

  if (existingIdx >= 0) {
    action = 'add';
    const prev = book.positions[existingIdx];
    const prevQty = toDec(prev.qty);
    const prevEntry = toDec(prev.entryPrice);
    const prevMargin = toDec(prev.margin);

    const newQty = prevQty.plus(qty);
    const totalNotional = prevQty.times(prevEntry).plus(qty.times(price));
    const newEntry = totalNotional.div(newQty);

    // Astra merge rule: merged position takes the NEW order's leverage, and total margin
    // recomputes as totalNotional / newLeverage with availableBalance absorbing the delta.
    const newMargin = totalNotional.div(leverage).toDecimalPlaces(8, Decimal.ROUND_UP);
    posMarginDelta = newMargin.minus(prevMargin);
    extraFromAvailable = reservedOrderMargin
      ? posMarginDelta.minus(reservedOrderMargin)
      : posMarginDelta;

    if (extraFromAvailable.gt(available)) {
      return {
        ok: false,
        code: 'INSUFFICIENT_BALANCE',
        error: `Merging at ${leverage}x requires ${extraFromAvailable.toFixed(2)} USDT more margin, but only ${available.toFixed(2)} USDT is available.`,
        book,
      };
    }

    updatedPos = {
      ...prev,
      qty: fmt8(newQty),
      entryPrice: fmt8(newEntry),
      margin: fmt8(newMargin),
      leverage,
      updatedAt: now,
    };
    nextPositions = [...book.positions];
    nextPositions[existingIdx] = updatedPos;
  } else {
    action = 'open';
    const marginToLock = reservedOrderMargin ?? calcInitialMargin(qty, price, leverage);
    extraFromAvailable = reservedOrderMargin ? DEC_ZERO : marginToLock;
    if (extraFromAvailable.gt(available)) {
      return {
        ok: false,
        code: 'INSUFFICIENT_BALANCE',
        error: `Requires ${extraFromAvailable.toFixed(2)} USDT margin, but only ${available.toFixed(2)} USDT is available.`,
        book,
      };
    }

    posMarginDelta = marginToLock;
    updatedPos = {
      id: nextId('pos'),
      bookId: book.id,
      symbol,
      side,
      mode,
      qty: fmt8(qty),
      entryPrice: fmt8(price),
      leverage,
      margin: fmt8(marginToLock),
      openedAt: now,
      updatedAt: now,
    };
    nextPositions = [...book.positions, updatedPos];
  }

  const trade: TradeRecord = {
    id: nextId('trd'),
    bookId: book.id,
    symbol,
    side,
    mode,
    action,
    qty: fmt8(qty),
    price: fmt8(price),
    leverage: updatedPos.leverage,
    realizedPnL: fmt8(DEC_ZERO),
    marginDelta: fmt8(posMarginDelta),
    timestamp: now,
  };

  const ledgerEvent: LedgerEvent = {
    id: nextId('ldg'),
    bookId: book.id,
    type: fromOrderId ? 'order_fill' : action,
    symbol,
    positionId: updatedPos.id,
    orderId: fromOrderId,
    walletDelta: fmt8(DEC_ZERO),
    availableDelta: fmt8(extraFromAvailable.negated()),
    marginDelta: fmt8(posMarginDelta),
    note: fromOrderId
      ? `Filled limit ${side.toUpperCase()} ${fmt8(qty)} ${symbol} @ ${fmt8(price)} (${leverage}x ${mode})`
      : `${action === 'open' ? 'Opened' : 'Added to'} ${side.toUpperCase()} ${fmt8(qty)} ${symbol} @ ${fmt8(price)} (${leverage}x ${mode})`,
    timestamp: now,
  };

  return {
    ok: true,
    value: updatedPos,
    book: {
      ...book,
      positions: nextPositions,
      trades: [trade, ...book.trades],
      ledger: [ledgerEvent, ...book.ledger],
    },
  };
}

export function openMarketOrder(
  book: BookState,
  params: OpenOrderParams,
  instrument: InstrumentConfig
): EngineResult<Position> {
  if (!instrument.enabled) {
    return { ok: false, code: 'INSTRUMENT_DISABLED', error: `${instrument.symbol} is disabled.`, book };
  }
  const levErr = validateLeverage(params.leverage, instrument);
  if (levErr) {
    return { ok: false, code: 'INVALID_LEVERAGE', error: levErr, book };
  }
  const qty = toDec(params.qty);
  const price = toDec(params.price);
  if (!qty.isFinite() || qty.lte(0)) {
    return { ok: false, code: 'INVALID_QTY', error: 'Order size must be greater than 0.', book };
  }
  if (!price.isFinite() || price.lte(0)) {
    return { ok: false, code: 'INVALID_PRICE', error: 'Execution price must be greater than 0.', book };
  }

  return applyPositionEntry(book, {
    symbol: params.symbol,
    side: params.side,
    mode: params.mode,
    qty,
    price,
    leverage: params.leverage,
    now: params.timestamp ?? Date.now(),
  });
}

export function placeLimitOrder(
  book: BookState,
  params: OpenOrderParams,
  instrument: InstrumentConfig
): EngineResult<OpenOrder> {
  if (!instrument.enabled) {
    return { ok: false, code: 'INSTRUMENT_DISABLED', error: `${instrument.symbol} is disabled.`, book };
  }
  const levErr = validateLeverage(params.leverage, instrument);
  if (levErr) {
    return { ok: false, code: 'INVALID_LEVERAGE', error: levErr, book };
  }
  const qty = toDec(params.qty);
  const limitPrice = toDec(params.price);
  if (!qty.isFinite() || qty.lte(0)) {
    return { ok: false, code: 'INVALID_QTY', error: 'Order size must be greater than 0.', book };
  }
  if (!limitPrice.isFinite() || limitPrice.lte(0)) {
    return { ok: false, code: 'INVALID_PRICE', error: 'Limit price must be greater than 0.', book };
  }

  const reservedMargin = calcInitialMargin(qty, limitPrice, params.leverage);
  const available = getAvailableBalance(book);
  if (reservedMargin.gt(available)) {
    return {
      ok: false,
      code: 'INSUFFICIENT_BALANCE',
      error: `Limit order needs ${reservedMargin.toFixed(2)} USDT margin reserved, but only ${available.toFixed(2)} USDT is available.`,
      book,
    };
  }

  const now = params.timestamp ?? Date.now();
  const order: OpenOrder = {
    id: nextId('ord'),
    bookId: book.id,
    symbol: params.symbol,
    side: params.side,
    mode: params.mode,
    qty: fmt8(qty),
    limitPrice: fmt8(limitPrice),
    leverage: params.leverage,
    reservedMargin: fmt8(reservedMargin),
    createdAt: now,
  };

  const ledgerEvent: LedgerEvent = {
    id: nextId('ldg'),
    bookId: book.id,
    type: 'order_reserve',
    symbol: order.symbol,
    orderId: order.id,
    walletDelta: fmt8(DEC_ZERO),
    availableDelta: fmt8(reservedMargin.negated()),
    marginDelta: fmt8(reservedMargin),
    note: `Reserved ${reservedMargin.toFixed(2)} USDT for limit ${order.side.toUpperCase()} ${order.symbol} @ ${order.limitPrice}`,
    timestamp: now,
  };

  return {
    ok: true,
    value: order,
    book: {
      ...book,
      openOrders: [order, ...book.openOrders],
      ledger: [ledgerEvent, ...book.ledger],
    },
  };
}

export function cancelLimitOrder(
  book: BookState,
  orderId: string,
  timestamp = Date.now()
): EngineResult<OpenOrder> {
  const order = book.openOrders.find((o) => o.id === orderId);
  if (!order) {
    return { ok: false, code: 'ORDER_NOT_FOUND', error: `Order ${orderId} not found.`, book };
  }
  const released = toDec(order.reservedMargin);
  const ledgerEvent: LedgerEvent = {
    id: nextId('ldg'),
    bookId: book.id,
    type: 'order_cancel',
    symbol: order.symbol,
    orderId: order.id,
    walletDelta: fmt8(DEC_ZERO),
    availableDelta: fmt8(released),
    marginDelta: fmt8(released.negated()),
    note: `Cancelled limit ${order.side.toUpperCase()} ${order.symbol} @ ${order.limitPrice}; released ${released.toFixed(2)} USDT`,
    timestamp,
  };

  return {
    ok: true,
    value: order,
    book: {
      ...book,
      openOrders: book.openOrders.filter((o) => o.id !== orderId),
      ledger: [ledgerEvent, ...book.ledger],
    },
  };
}

export function fillLimitOrder(
  book: BookState,
  orderId: string,
  _instrument: InstrumentConfig,
  fillPrice?: string | number,
  timestamp = Date.now()
): EngineResult<Position> {
  const order = book.openOrders.find((o) => o.id === orderId);
  if (!order) {
    return { ok: false, code: 'ORDER_NOT_FOUND', error: `Order ${orderId} not found.`, book };
  }
  const bookWithoutOrder: BookState = {
    ...book,
    openOrders: book.openOrders.filter((o) => o.id !== orderId),
  };
  const price = fillPrice !== undefined ? toDec(fillPrice) : toDec(order.limitPrice);
  const qty = toDec(order.qty);
  const reserved = toDec(order.reservedMargin);

  const res = applyPositionEntry(bookWithoutOrder, {
    symbol: order.symbol,
    side: order.side,
    mode: order.mode,
    qty,
    price,
    leverage: order.leverage,
    reservedOrderMargin: reserved,
    now: timestamp,
    fromOrderId: order.id,
  });
  // If merging requires more extra margin than available, preserve original book untouched
  if (!res.ok) {
    return { ...res, book };
  }
  return res;
}

export function closePosition(
  book: BookState,
  positionId: string,
  closePrice: string | number,
  closeQty?: string | number,
  timestamp = Date.now()
): EngineResult<{ realizedPnL: string; closedQty: string; releasedMargin: string }> {
  const idx = book.positions.findIndex((p) => p.id === positionId);
  if (idx < 0) {
    return { ok: false, code: 'POSITION_NOT_FOUND', error: `Position ${positionId} not found.`, book };
  }
  const pos = book.positions[idx];
  const price = toDec(closePrice);
  if (!price.isFinite() || price.lte(0)) {
    return { ok: false, code: 'INVALID_PRICE', error: 'Close price must be greater than 0.', book };
  }

  const posQty = toDec(pos.qty);
  const reqQty = closeQty === undefined ? posQty : toDec(closeQty);
  if (!reqQty.isFinite() || reqQty.lte(0) || reqQty.gt(posQty)) {
    return { ok: false, code: 'INVALID_QTY', error: 'Close size must be between 0 and position size.', book };
  }

  const isFull = reqQty.eq(posQty);
  const posMargin = toDec(pos.margin);
  const releasedMargin = isFull
    ? posMargin
    : posMargin.times(reqQty.div(posQty)).toDecimalPlaces(8, Decimal.ROUND_DOWN);

  const realized = calcUnrealizedPnL(pos.side, reqQty, pos.entryPrice, price).toDecimalPlaces(8);
  const nextWallet = toDec(book.walletBalance).plus(realized);
  const nextRealizedTotal = toDec(book.realizedPnL).plus(realized);

  let nextPositions: Position[];
  if (isFull) {
    nextPositions = book.positions.filter((p) => p.id !== positionId);
  } else {
    nextPositions = [...book.positions];
    nextPositions[idx] = {
      ...pos,
      qty: fmt8(posQty.minus(reqQty)),
      margin: fmt8(posMargin.minus(releasedMargin)),
      updatedAt: timestamp,
    };
  }

  const action = isFull ? 'close' : 'partial_close';
  const trade: TradeRecord = {
    id: nextId('trd'),
    bookId: book.id,
    symbol: pos.symbol,
    side: pos.side,
    mode: pos.mode,
    action,
    qty: fmt8(reqQty),
    price: fmt8(price),
    leverage: pos.leverage,
    realizedPnL: fmt8(realized),
    marginDelta: fmt8(releasedMargin.negated()),
    timestamp,
  };

  const ledgerEvent: LedgerEvent = {
    id: nextId('ldg'),
    bookId: book.id,
    type: action,
    symbol: pos.symbol,
    positionId: pos.id,
    walletDelta: fmt8(realized),
    availableDelta: fmt8(releasedMargin.plus(realized)),
    marginDelta: fmt8(releasedMargin.negated()),
    note: `${isFull ? 'Closed' : 'Partially closed'} ${pos.side.toUpperCase()} ${fmt8(reqQty)} ${pos.symbol} @ ${fmt8(price)} (P&L ${realized.gte(0) ? '+' : ''}${realized.toFixed(2)} USDT)`,
    timestamp,
  };

  return {
    ok: true,
    value: {
      realizedPnL: fmt8(realized),
      closedQty: fmt8(reqQty),
      releasedMargin: fmt8(releasedMargin),
    },
    book: {
      ...book,
      walletBalance: fmt8(nextWallet),
      realizedPnL: fmt8(nextRealizedTotal),
      positions: nextPositions,
      trades: [trade, ...book.trades],
      ledger: [ledgerEvent, ...book.ledger],
    },
  };
}

/**
 * Adjust leverage on an open position — MOVES real margin!
 *   - Lower leverage -> adds margin from availableBalance, pushes isolated liq price away.
 *   - Raise leverage -> releases margin back to availableBalance, pulls isolated liq price closer.
 *   - Rejected atomically if balance is insufficient or isolated raise would breach MM.
 */
export function adjustLeverage(
  book: BookState,
  positionId: string,
  newLeverage: number,
  markPrice: string | number,
  instrument: InstrumentConfig,
  markPrices: MarkPriceMap = {},
  timestamp = Date.now()
): EngineResult<{
  oldLeverage: number;
  newLeverage: number;
  marginDelta: string;
  oldMargin: string;
  newMargin: string;
  oldLiqPrice: string | null;
  newLiqPrice: string | null;
}> {
  const idx = book.positions.findIndex((p) => p.id === positionId);
  if (idx < 0) {
    return { ok: false, code: 'POSITION_NOT_FOUND', error: `Position ${positionId} not found.`, book };
  }
  const pos = book.positions[idx];
  const avail = getAvailableBalance(book);
  const crossOtherEquity =
    pos.mode === 'cross' ? getCrossOtherEquity(book, pos.id, markPrices) : undefined;

  const preview = calcLeverageChangePreview(
    pos,
    newLeverage,
    markPrice,
    avail,
    instrument,
    crossOtherEquity
  );

  if (!preview.allowed) {
    return {
      ok: false,
      code: preview.rejectCode ?? 'INVALID_LEVERAGE',
      error: preview.rejectReason ?? 'Leverage adjustment rejected.',
      book,
    };
  }

  const delta = toDec(preview.marginDelta);
  const nextPositions = [...book.positions];
  nextPositions[idx] = {
    ...pos,
    leverage: newLeverage,
    margin: preview.newMargin,
    updatedAt: timestamp,
  };

  const ledgerEvent: LedgerEvent = {
    id: nextId('ldg'),
    bookId: book.id,
    type: 'leverage_adjust',
    symbol: pos.symbol,
    positionId: pos.id,
    walletDelta: fmt8(DEC_ZERO),
    availableDelta: fmt8(delta.negated()),
    marginDelta: preview.marginDelta,
    note:
      delta.gt(0)
        ? `Lowered ${pos.symbol} ${pos.side.toUpperCase()} (${pos.mode}) ${pos.leverage}x -> ${newLeverage}x: added ${delta.toFixed(2)} USDT margin`
        : `Raised ${pos.symbol} ${pos.side.toUpperCase()} (${pos.mode}) ${pos.leverage}x -> ${newLeverage}x: released ${delta.abs().toFixed(2)} USDT margin`,
    timestamp,
  };

  return {
    ok: true,
    value: {
      oldLeverage: preview.oldLeverage,
      newLeverage: preview.newLeverage,
      marginDelta: preview.marginDelta,
      oldMargin: preview.oldMargin,
      newMargin: preview.newMargin,
      oldLiqPrice: preview.oldLiqPrice,
      newLiqPrice: preview.newLiqPrice,
    },
    book: {
      ...book,
      positions: nextPositions,
      ledger: [ledgerEvent, ...book.ledger],
    },
  };
}

/**
 * Manually add or reduce margin on an ISOLATED position (Bitunix behavior).
 * Quantity, entry price, and displayed leverage setting remain unchanged.
 * Reducing cannot take margin below maintenance margin (or margin+uPnL <= MM).
 * Rejected for cross positions.
 */
export function adjustPositionMargin(
  book: BookState,
  positionId: string,
  deltaUsdt: string | number,
  markPrice: string | number,
  timestamp = Date.now()
): EngineResult<{
  oldMargin: string;
  newMargin: string;
  marginDelta: string;
  oldLiqPrice: string | null;
  newLiqPrice: string | null;
}> {
  const idx = book.positions.findIndex((p) => p.id === positionId);
  if (idx < 0) {
    return { ok: false, code: 'POSITION_NOT_FOUND', error: `Position ${positionId} not found.`, book };
  }
  const pos = book.positions[idx];
  const avail = getAvailableBalance(book);
  const preview = calcMarginAdjustPreview(pos, deltaUsdt, markPrice, avail);
  if (!preview.allowed) {
    return {
      ok: false,
      code: preview.rejectCode ?? 'INVALID_AMOUNT',
      error: preview.rejectReason ?? 'Margin adjustment rejected.',
      book,
    };
  }

  const delta = toDec(preview.marginDelta);
  const nextPositions = [...book.positions];
  nextPositions[idx] = {
    ...pos,
    margin: preview.newMargin,
    updatedAt: timestamp,
  };

  const ledgerEvent: LedgerEvent = {
    id: nextId('ldg'),
    bookId: book.id,
    type: 'margin_adjust',
    symbol: pos.symbol,
    positionId: pos.id,
    walletDelta: fmt8(DEC_ZERO),
    availableDelta: fmt8(delta.negated()),
    marginDelta: preview.marginDelta,
    note:
      delta.gt(0)
        ? `Added ${delta.toFixed(2)} USDT margin to isolated ${pos.symbol} ${pos.side.toUpperCase()} (qty & entry unchanged)`
        : `Reduced ${delta.abs().toFixed(2)} USDT margin from isolated ${pos.symbol} ${pos.side.toUpperCase()} (qty & entry unchanged)`,
    timestamp,
  };

  return {
    ok: true,
    value: {
      oldMargin: preview.oldMargin,
      newMargin: preview.newMargin,
      marginDelta: preview.marginDelta,
      oldLiqPrice: preview.oldLiqPrice,
      newLiqPrice: preview.newLiqPrice,
    },
    book: {
      ...book,
      positions: nextPositions,
      ledger: [ledgerEvent, ...book.ledger],
    },
  };
}

export interface ProcessMarksResult {
  book: BookState;
  filledOrderIds: string[];
  liquidatedIsolatedIds: string[];
  liquidatedCrossIds: string[];
}

/**
 * Tick live mark prices into a book:
 *  1) Fill eligible resting limit orders (long: mark <= limit; short: mark >= limit).
 *  2) Liquidate any isolated position whose mark crosses its liquidation price (forfeits ONLY its margin).
 *  3) Check cross pool: when total cross equity <= total cross MM, liquidate ALL cross positions together,
 *     clamping total loss to crossWallet so availableBalance never goes negative and isolated positions stay untouched.
 */
export function processMarkPrices(
  inputBook: BookState,
  markPrices: MarkPriceMap,
  instrumentsBySymbol: Record<string, InstrumentConfig>,
  timestamp = Date.now()
): ProcessMarksResult {
  let book = inputBook;
  const filledOrderIds: string[] = [];
  const liquidatedIsolatedIds: string[] = [];
  const liquidatedCrossIds: string[] = [];

  // 1. Trigger eligible resting limit orders
  for (const order of [...book.openOrders]) {
    const rawMark = markPrices[order.symbol];
    const instrument = instrumentsBySymbol[order.symbol];
    if (rawMark === undefined || !instrument) continue;
    const mark = toDec(rawMark);
    const limit = toDec(order.limitPrice);
    const triggered = order.side === 'long' ? mark.lte(limit) : mark.gte(limit);
    if (triggered) {
      const res = fillLimitOrder(book, order.id, instrument, order.limitPrice, timestamp);
      if (res.ok) {
        book = res.book;
        filledOrderIds.push(order.id);
      }
    }
  }

  // 2. Check isolated positions independently
  for (const pos of [...book.positions]) {
    if (pos.mode !== 'isolated') continue;
    const rawMark = markPrices[pos.symbol];
    if (rawMark === undefined) continue;
    const mark = toDec(rawMark);
    const liq = calcIsolatedLiqPrice(pos.side, pos.qty, pos.entryPrice, pos.margin);
    if (!liq) continue;

    const hit = pos.side === 'long' ? mark.lte(liq) : mark.gte(liq);
    if (!hit) continue;

    const forfeited = toDec(pos.margin);
    const loss = forfeited.negated();
    liquidatedIsolatedIds.push(pos.id);

    const trade: TradeRecord = {
      id: nextId('trd'),
      bookId: book.id,
      symbol: pos.symbol,
      side: pos.side,
      mode: 'isolated',
      action: 'liquidate_isolated',
      qty: pos.qty,
      price: fmt8(mark),
      leverage: pos.leverage,
      realizedPnL: fmt8(loss),
      marginDelta: fmt8(loss),
      timestamp,
    };

    const ledgerEvent: LedgerEvent = {
      id: nextId('ldg'),
      bookId: book.id,
      type: 'liquidate_isolated',
      symbol: pos.symbol,
      positionId: pos.id,
      walletDelta: fmt8(loss),
      availableDelta: fmt8(DEC_ZERO), // availableBalance untouched!
      marginDelta: fmt8(loss),
      note: `LIQUIDATED isolated ${pos.side.toUpperCase()} ${pos.symbol} @ ${fmt8(mark)} — forfeited ${forfeited.toFixed(2)} USDT assigned margin`,
      timestamp,
    };

    book = {
      ...book,
      walletBalance: fmt8(toDec(book.walletBalance).plus(loss)),
      realizedPnL: fmt8(toDec(book.realizedPnL).plus(loss)),
      positions: book.positions.filter((p) => p.id !== pos.id),
      trades: [trade, ...book.trades],
      ledger: [ledgerEvent, ...book.ledger],
    };
  }

  // 3. Check shared cross pool (all cross positions liquidate together when crossEquity <= totalCrossMM)
  const crossPositions = book.positions.filter((p) => p.mode === 'cross');
  if (crossPositions.length > 0) {
    const crossWallet = getCrossWallet(book);
    let crossUPnL = DEC_ZERO;
    let totalCrossMM = DEC_ZERO;
    const perPosUPnL = new Map<string, Decimal>();

    for (const pos of crossPositions) {
      const mark = getMarkFor(pos.symbol, markPrices, pos.entryPrice);
      const upnl = calcUnrealizedPnL(pos.side, pos.qty, pos.entryPrice, mark);
      perPosUPnL.set(pos.id, upnl);
      crossUPnL = crossUPnL.plus(upnl);
      totalCrossMM = totalCrossMM.plus(calcMaintenanceMargin(pos.qty, mark));
    }

    const crossEquity = crossWallet.plus(crossUPnL);
    if (crossEquity.lte(totalCrossMM)) {
      const rawLoss = crossUPnL.lt(0) ? crossUPnL.negated() : DEC_ZERO;
      const clampedWalletLoss = Decimal.min(crossWallet, rawLoss).toDecimalPlaces(8);
      const deficit = rawLoss.gt(crossWallet) ? rawLoss.minus(crossWallet).toDecimalPlaces(8) : DEC_ZERO;
      const freedCrossMargin = sumReservedCross(book);

      const newTrades: TradeRecord[] = [];
      const newLedger: LedgerEvent[] = [];

      for (const pos of crossPositions) {
        const mark = getMarkFor(pos.symbol, markPrices, pos.entryPrice);
        const posUPnL = perPosUPnL.get(pos.id) ?? DEC_ZERO;
        liquidatedCrossIds.push(pos.id);
        newTrades.push({
          id: nextId('trd'),
          bookId: book.id,
          symbol: pos.symbol,
          side: pos.side,
          mode: 'cross',
          action: 'liquidate_cross',
          qty: pos.qty,
          price: fmt8(mark),
          leverage: pos.leverage,
          realizedPnL: fmt8(posUPnL),
          marginDelta: fmt8(toDec(pos.margin).negated()),
          timestamp,
        });
      }

      const prevAvailable = getAvailableBalance(book);
      const nextWallet = toDec(book.walletBalance).minus(clampedWalletLoss);
      const nextRealized = toDec(book.realizedPnL).minus(clampedWalletLoss);
      const nextDeficit = toDec(book.liquidationDeficit).plus(deficit);
      const nextPositions = book.positions.filter((p) => p.mode !== 'cross');
      const nextAvailable = nextWallet.minus(sumLockedIsolated({ ...book, positions: nextPositions })).minus(sumReservedOrders(book));

      newLedger.push({
        id: nextId('ldg'),
        bookId: book.id,
        type: 'liquidate_cross',
        walletDelta: fmt8(clampedWalletLoss.negated()),
        availableDelta: fmt8(nextAvailable.minus(prevAvailable)),
        marginDelta: fmt8(freedCrossMargin.negated()),
        note:
          deficit.gt(0)
            ? `LIQUIDATED ${crossPositions.length} cross position(s) — loss clamped to ${clampedWalletLoss.toFixed(2)} USDT cross balance (deficit ${deficit.toFixed(2)} USDT logged)`
            : `LIQUIDATED ${crossPositions.length} cross position(s) — cross equity ${crossEquity.toFixed(2)} <= MM ${totalCrossMM.toFixed(2)} (realized -${clampedWalletLoss.toFixed(2)} USDT)`,
        timestamp,
      });

      book = {
        ...book,
        walletBalance: fmt8(nextWallet),
        realizedPnL: fmt8(nextRealized),
        liquidationDeficit: fmt8(nextDeficit),
        positions: nextPositions,
        trades: [...newTrades, ...book.trades],
        ledger: [...newLedger, ...book.ledger],
      };
    }
  }

  return { book, filledOrderIds, liquidatedIsolatedIds, liquidatedCrossIds };
}
