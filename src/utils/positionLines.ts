import type { PositionView, Side } from '../engine/types';

export const SIDE_COLORS: Record<Side, string> = {
  long: '#0ecb81', // market green — never gold
  short: '#f6465d', // market red — never gold
};

export interface ChartPriceLineSpec {
  id: string;
  positionId: string;
  kind: 'entry' | 'liq';
  side: Side;
  price: number;
  color: string;
  lineStyle: 'solid' | 'dashed';
  title: string;
}

/**
 * Pure mapper converting the ACTIVE book's open PositionViews into chart price-line specs
 * for the currently selected symbol.
 *
 * Rules:
 * - Solid line at entry price (green LONG / red SHORT), titled e.g. "LONG 2.000".
 * - Dashed line at liquidation price in same side color, titled "Liq".
 * - Positions whose liquidation price is null / non-finite / <= 0 (e.g. cross "—") get NO liq line.
 * - Hedge Mode: every row (LONG, SHORT, isolated, cross) produces its own lines independently.
 */
export function buildPositionPriceLines(
  activeBookPositions: readonly PositionView[],
  symbol: string,
  qtyPrecision: number
): ChartPriceLineSpec[] {
  const lines: ChartPriceLineSpec[] = [];

  for (const pos of activeBookPositions) {
    if (pos.symbol !== symbol) continue;

    const color = SIDE_COLORS[pos.side];
    const entryPrice = Number(pos.entryPrice);
    if (Number.isFinite(entryPrice) && entryPrice > 0) {
      const qtyNum = Number(pos.qty);
      const qtyLabel = Number.isFinite(qtyNum) ? qtyNum.toFixed(qtyPrecision) : pos.qty;
      lines.push({
        id: `${pos.id}:entry`,
        positionId: pos.id,
        kind: 'entry',
        side: pos.side,
        price: entryPrice,
        color,
        lineStyle: 'solid',
        title: `${pos.side.toUpperCase()} ${qtyLabel}`,
      });
    }

    if (pos.liqPrice !== null) {
      const liqPrice = Number(pos.liqPrice);
      if (Number.isFinite(liqPrice) && liqPrice > 0) {
        lines.push({
          id: `${pos.id}:liq`,
          positionId: pos.id,
          kind: 'liq',
          side: pos.side,
          price: liqPrice,
          color,
          lineStyle: 'dashed',
          title: 'Liq',
        });
      }
    }
  }

  return lines;
}
