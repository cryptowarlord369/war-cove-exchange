import { useEffect, useState } from 'react';
import type { InstrumentConfig } from '../config/instruments';

interface OrderPanelProps {
  instrument: InstrumentConfig;
  markPrice?: number;
}

/**
 * Phase 1 read-only order panel shell.
 * Displays the exact Bitunix-style controls (gold tabs/leverage, green Long, red Short)
 * with order execution disabled until Phase 2 (margin engine) and Phase 3 (trading surface).
 */
export function OrderPanel({ instrument, markPrice }: OrderPanelProps) {
  const [marginMode, setMarginMode] = useState<'isolated' | 'cross'>('isolated');
  const [orderType, setOrderType] = useState<'market' | 'limit'>('market');
  const [leverage, setLeverage] = useState<number>(Math.min(10, instrument.maxLeverage));

  useEffect(() => {
    setLeverage((prev) => Math.min(Math.max(prev, instrument.minLeverage), instrument.maxLeverage));
  }, [instrument.minLeverage, instrument.maxLeverage]);

  return (
    <div className="panel order-panel">
      <div className="op-top-row">
        <div className="mode-pills">
          <button
            type="button"
            className={`mode-pill ${marginMode === 'isolated' ? 'active' : ''}`}
            onClick={() => setMarginMode('isolated')}
          >
            Isolated
          </button>
          <button
            type="button"
            className={`mode-pill ${marginMode === 'cross' ? 'active' : ''}`}
            onClick={() => setMarginMode('cross')}
          >
            Cross
          </button>
        </div>
        <span className="lev-badge num">
          {leverage}x / {instrument.maxLeverage}x
        </span>
      </div>

      <div className="op-tabs">
        <button
          type="button"
          className={`op-tab ${orderType === 'market' ? 'active' : ''}`}
          onClick={() => setOrderType('market')}
        >
          Market
        </button>
        <button
          type="button"
          className={`op-tab ${orderType === 'limit' ? 'active' : ''}`}
          onClick={() => setOrderType('limit')}
        >
          Limit
        </button>
      </div>

      <div className="op-field">
        <div className="op-label-row">
          <span>Leverage</span>
          <span className="num" style={{ color: 'var(--gold-bright)' }}>
            {leverage}x ({marginMode.toUpperCase()})
          </span>
        </div>
        <input
          type="range"
          className="op-slider"
          min={instrument.minLeverage}
          max={instrument.maxLeverage}
          step={1}
          value={leverage}
          onChange={(e) => setLeverage(Number(e.target.value))}
          aria-label="Leverage"
        />
      </div>

      <div className="op-field">
        <div className="op-label-row">
          <span>Price</span>
          <span>{orderType === 'market' ? 'Best available' : 'USDT'}</span>
        </div>
        <div className="op-input-wrap">
          <input
            type="text"
            disabled
            value={
              orderType === 'market'
                ? 'Market Price'
                : markPrice
                  ? markPrice.toFixed(instrument.pricePrecision)
                  : '—'
            }
          />
          <span className="op-unit">USDT</span>
        </div>
      </div>

      <div className="op-field">
        <div className="op-label-row">
          <span>Size</span>
          <span>Avail: 10,000.00 USDT</span>
        </div>
        <div className="op-input-wrap">
          <input type="text" disabled placeholder="0.00" />
          <span className="op-unit">{instrument.baseAsset}</span>
        </div>
      </div>

      <div className="op-buttons">
        <button type="button" className="btn-long" disabled title="Trading unlocks in Phase 3">
          Open Long
        </button>
        <button type="button" className="btn-short" disabled title="Trading unlocks in Phase 3">
          Open Short
        </button>
      </div>

      <div className="phase-note">
        <strong>Phase 2 — Margin Engine Ready:</strong> Isolated/cross math, flat 0.5% MMR, and real leverage ΔM logic are tested in the Engine Check tab below. Live paper order execution unlocks in Phase 3.
      </div>
    </div>
  );
}
