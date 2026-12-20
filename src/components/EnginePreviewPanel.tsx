import { useMemo, useState } from 'react';
import type { InstrumentConfig } from '../config/instruments';
import {
  calcInitialMargin,
  calcIsolatedLiqPrice,
  calcLeverageChangePreview,
  calcMaintenanceMargin,
} from '../engine/math';
import { formatPrice } from '../utils/format';

interface EnginePreviewPanelProps {
  instrument: InstrumentConfig;
  markPrice?: number;
}

/**
 * Phase 2 read-only live verification panel wired directly to `src/engine/math.ts`.
 * Lets the owner inspect exact USDT margin, MM, liquidation price, and leverage-adjustment
 * deltas against the live Bitunix mark price before trading unlocks in Phase 3.
 */
export function EnginePreviewPanel({ instrument, markPrice }: EnginePreviewPanelProps) {
  const [side, setSide] = useState<'long' | 'short'>('long');
  const [notionalUsdt, setNotionalUsdt] = useState<number>(1000);
  const [fromLev, setFromLev] = useState<number>(10);
  const [toLev, setToLev] = useState<number>(5);

  const effectiveMark = markPrice && markPrice > 0 ? markPrice : 100;

  const calc = useMemo(() => {
    const qty = notionalUsdt / effectiveMark;
    const oldIm = calcInitialMargin(qty, effectiveMark, fromLev);
    const mm = calcMaintenanceMargin(qty, effectiveMark);
    const oldLiq = calcIsolatedLiqPrice(side, qty, effectiveMark, oldIm);
    const preview = calcLeverageChangePreview(
      {
        symbol: instrument.symbol,
        side,
        mode: 'isolated',
        qty: qty.toFixed(8),
        entryPrice: effectiveMark.toFixed(8),
        leverage: fromLev,
        margin: oldIm.toFixed(8),
      },
      toLev,
      effectiveMark,
      Math.max(0, 10000 - oldIm.toNumber()),
      instrument
    );
    return { qty, oldIm, mm, oldLiq, preview };
  }, [effectiveMark, fromLev, instrument, notionalUsdt, side, toLev]);

  const deltaNum = Number(calc.preview.marginDelta);

  return (
    <div className="engine-preview">
      <div className="engine-preview-controls">
        <div className="ep-field">
          <label>Side</label>
          <div className="mode-pills">
            <button
              type="button"
              className={`mode-pill ${side === 'long' ? 'active-green' : ''}`}
              onClick={() => setSide('long')}
            >
              Long
            </button>
            <button
              type="button"
              className={`mode-pill ${side === 'short' ? 'active-red' : ''}`}
              onClick={() => setSide('short')}
            >
              Short
            </button>
          </div>
        </div>

        <div className="ep-field">
          <label>Notional (USDT)</label>
          <input
            type="number"
            min={50}
            max={500000}
            step={100}
            value={notionalUsdt}
            onChange={(e) => setNotionalUsdt(Math.max(10, Number(e.target.value) || 0))}
          />
        </div>

        <div className="ep-field">
          <label>Start Lev (1x–{instrument.maxLeverage}x)</label>
          <input
            type="number"
            min={instrument.minLeverage}
            max={instrument.maxLeverage}
            value={fromLev}
            onChange={(e) =>
              setFromLev(Math.min(instrument.maxLeverage, Math.max(instrument.minLeverage, Math.round(Number(e.target.value) || 1))))
            }
          />
        </div>

        <div className="ep-field">
          <label>Adjust To (1x–{instrument.maxLeverage}x)</label>
          <input
            type="number"
            min={instrument.minLeverage}
            max={instrument.maxLeverage}
            value={toLev}
            onChange={(e) =>
              setToLev(Math.min(instrument.maxLeverage, Math.max(instrument.minLeverage, Math.round(Number(e.target.value) || 1))))
            }
          />
        </div>
      </div>

      <div className="engine-preview-stats num">
        <div className="ep-stat">
          <span>Live Mark ({instrument.symbol})</span>
          <strong>{formatPrice(effectiveMark, instrument.pricePrecision)} USDT</strong>
        </div>
        <div className="ep-stat">
          <span>Size ({instrument.baseAsset})</span>
          <strong>{calc.qty.toFixed(instrument.qtyPrecision)}</strong>
        </div>
        <div className="ep-stat">
          <span>Initial Margin ({fromLev}x)</span>
          <strong>{calc.oldIm.toFixed(2)} USDT</strong>
        </div>
        <div className="ep-stat">
          <span>Maint. Margin (0.5%)</span>
          <strong>{calc.mm.toFixed(2)} USDT</strong>
        </div>
        <div className="ep-stat">
          <span>Liq @ {fromLev}x → {toLev}x</span>
          <strong>
            {calc.oldLiq ? formatPrice(calc.oldLiq.toNumber(), instrument.pricePrecision) : '—'}
            {' → '}
            {calc.preview.newLiqPrice
              ? formatPrice(Number(calc.preview.newLiqPrice), instrument.pricePrecision)
              : '—'}
          </strong>
        </div>
        <div className="ep-stat">
          <span>Margin Moved (ΔM)</span>
          <strong className={deltaNum > 0 ? 'down' : deltaNum < 0 ? 'up' : ''}>
            {!calc.preview.allowed && calc.preview.rejectCode !== 'NO_CHANGE'
              ? `REJECTED (${calc.preview.rejectCode})`
              : deltaNum > 0
                ? `-${deltaNum.toFixed(2)} USDT from avail`
                : deltaNum < 0
                  ? `+${Math.abs(deltaNum).toFixed(2)} USDT to avail`
                  : '0.00 USDT'}
          </strong>
        </div>
      </div>
    </div>
  );
}
