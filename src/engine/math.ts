import Decimal from 'decimal.js';
import { ENGINE_PARAMS, type InstrumentConfig } from '../config/instruments';
import type { LeveragePreview, MarginAdjustPreview, MarginMode, Position, Side } from './types';

// Configure high precision decimal arithmetic for zero float drift
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const DEC_ZERO = new Decimal(0);
export const DEC_ONE = new Decimal(1);
export const MMR = new Decimal(ENGINE_PARAMS.maintenanceMarginRate); // flat 0.5%

export function toDec(value: string | number | Decimal): Decimal {
  return value instanceof Decimal ? value : new Decimal(value);
}

/** Format settlement ledger value to exact 8 decimal places */
export function fmt8(d: Decimal, mode: Decimal.Rounding = Decimal.ROUND_HALF_UP): string {
  return d.toDecimalPlaces(8, mode).toFixed(8);
}

/** Position notional = qty * price */
export function calcNotional(qty: string | number | Decimal, price: string | number | Decimal): Decimal {
  return toDec(qty).times(toDec(price));
}

/**
 * Required initial margin = (qty * entryPrice) / leverage.
 * Uses ROUND_UP at 8dp so a position is never under-collateralized by rounding dust.
 */
export function calcInitialMargin(
  qty: string | number | Decimal,
  entryPrice: string | number | Decimal,
  leverage: number
): Decimal {
  return calcNotional(qty, entryPrice).div(leverage).toDecimalPlaces(8, Decimal.ROUND_UP);
}

/** Maintenance margin = MMR * qty * markPrice (flat 0.5%, no tiers) */
export function calcMaintenanceMargin(
  qty: string | number | Decimal,
  markPrice: string | number | Decimal,
  mmr: Decimal = MMR
): Decimal {
  return calcNotional(qty, markPrice).times(mmr);
}

/**
 * Unrealized P&L:
 *   Long:  qty * (markPrice - entryPrice)
 *   Short: qty * (entryPrice - markPrice)
 */
export function calcUnrealizedPnL(
  side: Side,
  qty: string | number | Decimal,
  entryPrice: string | number | Decimal,
  markPrice: string | number | Decimal
): Decimal {
  const q = toDec(qty);
  const diff = toDec(markPrice).minus(toDec(entryPrice));
  return side === 'long' ? q.times(diff) : q.times(diff).negated();
}

/**
 * Isolated liquidation price solving: assignedMargin + uPnL(P) = MMR * qty * P
 *   Long:  max(0, (qty * entryPrice - assignedMargin) / (qty * (1 - MMR)))
 *   Short: max(0, (qty * entryPrice + assignedMargin) / (qty * (1 + MMR)))
 * Returns `null` when <= 0 (e.g., 1x long cannot be liquidated above $0).
 */
export function calcIsolatedLiqPrice(
  side: Side,
  qty: string | number | Decimal,
  entryPrice: string | number | Decimal,
  assignedMargin: string | number | Decimal,
  mmr: Decimal = MMR
): Decimal | null {
  const q = toDec(qty);
  if (q.lte(0)) return null;
  const notionalEntry = q.times(toDec(entryPrice));
  const m = toDec(assignedMargin);
  const liq =
    side === 'long'
      ? notionalEntry.minus(m).div(q.times(DEC_ONE.minus(mmr)))
      : notionalEntry.plus(m).div(q.times(DEC_ONE.plus(mmr)));
  if (liq.lte(0)) return null;
  return liq;
}

/**
 * Per-position displayed Cross liquidation price (price at which position i alone triggers
 * cross liquidation while all other cross positions stay at their current mark prices):
 *   otherEquity = crossWallet + sum_{j != i}(uPnL_j - MM_j)
 *   Long:  max(0, (qty_i * entry_i - otherEquity) / (qty_i * (1 - MMR)))
 *   Short: max(0, (qty_i * entry_i + otherEquity) / (qty_i * (1 + MMR)))
 */
export function calcCrossLiqPrice(
  side: Side,
  qty: string | number | Decimal,
  entryPrice: string | number | Decimal,
  otherEquity: string | number | Decimal,
  mmr: Decimal = MMR
): Decimal | null {
  const q = toDec(qty);
  if (q.lte(0)) return null;
  const notionalEntry = q.times(toDec(entryPrice));
  const o = toDec(otherEquity);
  const liq =
    side === 'long'
      ? notionalEntry.minus(o).div(q.times(DEC_ONE.minus(mmr)))
      : notionalEntry.plus(o).div(q.times(DEC_ONE.plus(mmr)));
  if (liq.lte(0)) return null;
  return liq;
}

export function validateLeverage(leverage: number, instrument: InstrumentConfig): string | null {
  if (!Number.isInteger(leverage)) {
    return `Leverage must be a whole number (${instrument.minLeverage}x–${instrument.maxLeverage}x).`;
  }
  if (leverage < instrument.minLeverage || leverage > instrument.maxLeverage) {
    return `Leverage ${leverage}x is outside ${instrument.symbol}'s allowed range (${instrument.minLeverage}x–${instrument.maxLeverage}x).`;
  }
  return null;
}

/**
 * Compute exact margin movement and safety validation for changing an open position's leverage.
 * Pure preview — mutates nothing.
 */
export function calcLeverageChangePreview(
  position: Pick<Position, 'symbol' | 'side' | 'mode' | 'qty' | 'entryPrice' | 'leverage' | 'margin'>,
  newLeverage: number,
  markPrice: string | number | Decimal,
  availableBalance: string | number | Decimal,
  instrument: InstrumentConfig,
  crossOtherEquity?: string | number | Decimal
): LeveragePreview {
  const oldMargin = toDec(position.margin);
  const q = toDec(position.qty);
  const entry = toDec(position.entryPrice);
  const mark = toDec(markPrice);
  const avail = toDec(availableBalance);

  const calcLiq = (marginVal: Decimal, mode: MarginMode): string | null => {
    if (mode === 'isolated') {
      const l = calcIsolatedLiqPrice(position.side, q, entry, marginVal);
      return l ? fmt8(l) : null;
    }
    if (crossOtherEquity !== undefined) {
      const l = calcCrossLiqPrice(position.side, q, entry, crossOtherEquity);
      return l ? fmt8(l) : null;
    }
    return null;
  };

  const oldLiqPrice = calcLiq(oldMargin, position.mode);

  const levErr = validateLeverage(newLeverage, instrument);
  if (levErr) {
    return {
      oldLeverage: position.leverage,
      newLeverage,
      oldMargin: fmt8(oldMargin),
      newMargin: fmt8(oldMargin),
      marginDelta: fmt8(DEC_ZERO),
      oldLiqPrice,
      newLiqPrice: oldLiqPrice,
      allowed: false,
      rejectCode: 'INVALID_LEVERAGE',
      rejectReason: levErr,
    };
  }

  if (newLeverage === position.leverage) {
    return {
      oldLeverage: position.leverage,
      newLeverage,
      oldMargin: fmt8(oldMargin),
      newMargin: fmt8(oldMargin),
      marginDelta: fmt8(DEC_ZERO),
      oldLiqPrice,
      newLiqPrice: oldLiqPrice,
      allowed: false,
      rejectCode: 'NO_CHANGE',
      rejectReason: 'Leverage is already set to this value.',
    };
  }

  const newMargin = calcInitialMargin(q, entry, newLeverage);
  const marginDelta = newMargin.minus(oldMargin); // >0 = need to add from available; <0 = release back
  const newLiqPrice = calcLiq(newMargin, position.mode);

  // Lowering leverage requires additional margin from availableBalance
  if (marginDelta.gt(0) && marginDelta.gt(avail)) {
    return {
      oldLeverage: position.leverage,
      newLeverage,
      oldMargin: fmt8(oldMargin),
      newMargin: fmt8(newMargin),
      marginDelta: fmt8(marginDelta),
      oldLiqPrice,
      newLiqPrice,
      allowed: false,
      rejectCode: 'INSUFFICIENT_BALANCE',
      rejectReason: `Lowering leverage from ${position.leverage}x to ${newLeverage}x requires ${marginDelta.toFixed(2)} USDT more margin, but only ${avail.toFixed(2)} USDT is available.`,
    };
  }

  // Raising leverage on an isolated position cannot drop margin to or below maintenance margin at current mark
  if (position.mode === 'isolated' && marginDelta.lt(0)) {
    const uPnL = calcUnrealizedPnL(position.side, q, entry, mark);
    const mm = calcMaintenanceMargin(q, mark);
    if (newMargin.plus(uPnL).lte(mm)) {
      return {
        oldLeverage: position.leverage,
        newLeverage,
        oldMargin: fmt8(oldMargin),
        newMargin: fmt8(newMargin),
        marginDelta: fmt8(marginDelta),
        oldLiqPrice,
        newLiqPrice,
        allowed: false,
        rejectCode: 'LIQUIDATION_RISK',
        rejectReason: `Raising leverage to ${newLeverage}x would immediately drop margin + uPnL below maintenance margin at current mark price.`,
      };
    }
  }

  return {
    oldLeverage: position.leverage,
    newLeverage,
    oldMargin: fmt8(oldMargin),
    newMargin: fmt8(newMargin),
    marginDelta: fmt8(marginDelta),
    oldLiqPrice,
    newLiqPrice,
    allowed: true,
  };
}

/**
 * Pure preview for manually adding or reducing margin on an ISOLATED position.
 * Quantity, entry price, and displayed leverage setting stay unchanged (Bitunix behavior).
 * Cross positions are rejected because the shared account balance already backs them.
 */
export function calcMarginAdjustPreview(
  position: Pick<Position, 'symbol' | 'side' | 'mode' | 'qty' | 'entryPrice' | 'leverage' | 'margin'>,
  deltaUsdt: string | number | Decimal,
  markPrice: string | number | Decimal,
  availableBalance: string | number | Decimal
): MarginAdjustPreview {
  const oldMargin = toDec(position.margin);
  const q = toDec(position.qty);
  const entry = toDec(position.entryPrice);
  const mark = toDec(markPrice);
  const avail = toDec(availableBalance);
  const mm = calcMaintenanceMargin(q, mark);
  const uPnL = calcUnrealizedPnL(position.side, q, entry, mark);
  const oldLiq = calcIsolatedLiqPrice(position.side, q, entry, oldMargin);
  const oldLiqPrice = oldLiq ? fmt8(oldLiq) : null;

  const maxAddable = Decimal.max(DEC_ZERO, avail).toDecimalPlaces(8, Decimal.ROUND_DOWN);
  // Floor: newMargin >= MM AND newMargin + uPnL > MM (strictly above MM at current mark)
  const roomOverMmMargin = oldMargin.minus(mm);
  const roomOverMmEquity = oldMargin.plus(uPnL).minus(mm);
  const rawMaxReduce = Decimal.min(roomOverMmMargin, roomOverMmEquity);
  const maxReducible = Decimal.max(DEC_ZERO, rawMaxReduce).toDecimalPlaces(8, Decimal.ROUND_DOWN);

  if (position.mode !== 'isolated') {
    return {
      oldMargin: fmt8(oldMargin),
      newMargin: fmt8(oldMargin),
      marginDelta: fmt8(DEC_ZERO),
      maintenanceMargin: fmt8(mm),
      maxAddable: fmt8(DEC_ZERO),
      maxReducible: fmt8(DEC_ZERO),
      oldLiqPrice: null,
      newLiqPrice: null,
      allowed: false,
      rejectCode: 'INVALID_MODE',
      rejectReason: 'Cross positions share the full account balance; manual add/reduce margin is for isolated positions only.',
    };
  }

  let delta: Decimal;
  try {
    delta = toDec(deltaUsdt).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  } catch {
    return {
      oldMargin: fmt8(oldMargin),
      newMargin: fmt8(oldMargin),
      marginDelta: fmt8(DEC_ZERO),
      maintenanceMargin: fmt8(mm),
      maxAddable: fmt8(maxAddable),
      maxReducible: fmt8(maxReducible),
      oldLiqPrice,
      newLiqPrice: oldLiqPrice,
      allowed: false,
      rejectCode: 'INVALID_AMOUNT',
      rejectReason: 'Enter a valid USDT amount.',
    };
  }

  if (!delta.isFinite() || delta.eq(0)) {
    return {
      oldMargin: fmt8(oldMargin),
      newMargin: fmt8(oldMargin),
      marginDelta: fmt8(DEC_ZERO),
      maintenanceMargin: fmt8(mm),
      maxAddable: fmt8(maxAddable),
      maxReducible: fmt8(maxReducible),
      oldLiqPrice,
      newLiqPrice: oldLiqPrice,
      allowed: false,
      rejectCode: 'NO_CHANGE',
      rejectReason: 'Enter a non-zero margin adjustment amount.',
    };
  }

  const newMargin = oldMargin.plus(delta);
  const newLiq = newMargin.gt(0) ? calcIsolatedLiqPrice(position.side, q, entry, newMargin) : null;
  const newLiqPrice = newLiq ? fmt8(newLiq) : null;

  if (delta.gt(0) && delta.gt(avail)) {
    return {
      oldMargin: fmt8(oldMargin),
      newMargin: fmt8(newMargin),
      marginDelta: fmt8(delta),
      maintenanceMargin: fmt8(mm),
      maxAddable: fmt8(maxAddable),
      maxReducible: fmt8(maxReducible),
      oldLiqPrice,
      newLiqPrice,
      allowed: false,
      rejectCode: 'INSUFFICIENT_BALANCE',
      rejectReason: `Adding ${delta.toFixed(2)} USDT requires more than the ${avail.toFixed(2)} USDT available.`,
    };
  }

  if (delta.lt(0)) {
    if (newMargin.lte(0) || newMargin.lt(mm)) {
      return {
        oldMargin: fmt8(oldMargin),
        newMargin: fmt8(newMargin),
        marginDelta: fmt8(delta),
        maintenanceMargin: fmt8(mm),
        maxAddable: fmt8(maxAddable),
        maxReducible: fmt8(maxReducible),
        oldLiqPrice,
        newLiqPrice,
        allowed: false,
        rejectCode: 'LIQUIDATION_RISK',
        rejectReason: `Cannot reduce margin below maintenance margin (${mm.toFixed(2)} USDT). Max reducible: ${maxReducible.toFixed(2)} USDT.`,
      };
    }
    if (newMargin.plus(uPnL).lte(mm)) {
      return {
        oldMargin: fmt8(oldMargin),
        newMargin: fmt8(newMargin),
        marginDelta: fmt8(delta),
        maintenanceMargin: fmt8(mm),
        maxAddable: fmt8(maxAddable),
        maxReducible: fmt8(maxReducible),
        oldLiqPrice,
        newLiqPrice,
        allowed: false,
        rejectCode: 'LIQUIDATION_RISK',
        rejectReason: `Reducing by ${delta.abs().toFixed(2)} USDT would drop margin + uPnL at or below maintenance margin (${mm.toFixed(2)} USDT). Max reducible: ${maxReducible.toFixed(2)} USDT.`,
      };
    }
  }

  return {
    oldMargin: fmt8(oldMargin),
    newMargin: fmt8(newMargin),
    marginDelta: fmt8(delta),
    maintenanceMargin: fmt8(mm),
    maxAddable: fmt8(maxAddable),
    maxReducible: fmt8(maxReducible),
    oldLiqPrice,
    newLiqPrice,
    allowed: true,
  };
}
