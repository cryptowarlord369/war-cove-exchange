import { useEffect, useMemo, useState } from 'react';
import type { InstrumentConfig } from '../config/instruments';
import { calcInitialMargin, calcIsolatedLiqPrice, calcNotional } from '../engine/math';
import type { MarginMode, OrderType, Side } from '../engine/types';
import { formatPrice } from '../utils/format';

interface OrderPanelProps {
  instrument: InstrumentConfig;
  markPrice?: number;
  lastPrice?: number;
  availableBalance: string;
  pickedLimitPrice: string | null;
  onClearedPickedPrice: () => void;
  submitting: boolean;
  onSubmitOrder: (order: {
    orderType: OrderType;
    side: Side;
    mode: MarginMode;
    qty: string;
    price: string;
    leverage: number;
  }) => Promise<void>;
}

export function OrderPanel({
  instrument,
  markPrice,
  lastPrice,
  availableBalance,
  pickedLimitPrice,
  onClearedPickedPrice,
  submitting,
  onSubmitOrder,
}: OrderPanelProps) {
  const [marginMode, setMarginMode] = useState<MarginMode>('isolated');
  const [orderType, setOrderType] = useState<OrderType>('market');
  const [leverage, setLeverage] = useState<number>(Math.min(10, instrument.maxLeverage));
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [sizeInput, setSizeInput] = useState<string>('');

  useEffect(() => {
    setLeverage((prev) => Math.min(Math.max(prev, instrument.minLeverage), instrument.maxLeverage));
    setLimitPrice('');
    setSizeInput('');
  }, [instrument.symbol, instrument.minLeverage, instrument.maxLeverage]);

  useEffect(() => {
    if (pickedLimitPrice) {
      setOrderType('limit');
      setLimitPrice(pickedLimitPrice);
      onClearedPickedPrice();
    }
  }, [pickedLimitPrice, onClearedPickedPrice]);

  const effectiveExecPrice =
    orderType === 'market'
      ? (markPrice && markPrice > 0 ? markPrice : lastPrice ?? 0)
      : Number(limitPrice) || 0;

  const availNum = Math.max(0, Number(availableBalance) || 0);
  const qtyNum = Number(sizeInput) || 0;

  const preview = useMemo(() => {
    if (effectiveExecPrice <= 0 || qtyNum <= 0) return null;
    try {
      const notional = calcNotional(qtyNum, effectiveExecPrice);
      const im = calcInitialMargin(qtyNum, effectiveExecPrice, leverage);
      const liqLong = marginMode === 'isolated' ? calcIsolatedLiqPrice('long', qtyNum, effectiveExecPrice, im) : null;
      const liqShort = marginMode === 'isolated' ? calcIsolatedLiqPrice('short', qtyNum, effectiveExecPrice, im) : null;
      return {
        notional: notional.toNumber(),
        im: im.toNumber(),
        canAfford: im.toNumber() <= availNum + 1e-9,
        liqLong: liqLong ? liqLong.toNumber() : null,
        liqShort: liqShort ? liqShort.toNumber() : null,
      };
    } catch {
      return null;
    }
  }, [availNum, effectiveExecPrice, leverage, marginMode, qtyNum]);

  function applyPercent(pct: number) {
    if (effectiveExecPrice <= 0) return;
    const budget = availNum * pct;
    const rawQty = (budget * leverage) / effectiveExecPrice;
    const factor = 10 ** instrument.qtyPrecision;
    const floored = Math.floor(rawQty * factor) / factor;
    if (floored > 0) {
      setSizeInput(floored.toFixed(instrument.qtyPrecision));
    }
  }

  async function handleSubmit(side: Side) {
    if (effectiveExecPrice <= 0 || qtyNum <= 0 || submitting) return;
    await onSubmitOrder({
      orderType,
      side,
      mode: marginMode,
      qty: sizeInput,
      price: orderType === 'market' ? String(effectiveExecPrice) : limitPrice,
      leverage,
    });
  }

  const disableButtons = submitting || effectiveExecPrice <= 0 || qtyNum <= 0;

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
        <label className="lev-badge-input num" title={`Allowed: ${instrument.minLeverage}x–${instrument.maxLeverage}x`}>
          <input
            type="number"
            min={instrument.minLeverage}
            max={instrument.maxLeverage}
            step={1}
            value={leverage}
            onChange={(e) => {
              const v = Math.round(Number(e.target.value));
              if (Number.isFinite(v)) {
                setLeverage(Math.min(instrument.maxLeverage, Math.max(instrument.minLeverage, v)));
              }
            }}
          />
          <span>x / {instrument.maxLeverage}x</span>
        </label>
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
          onClick={() => {
            setOrderType('limit');
            if (!limitPrice && markPrice && markPrice > 0) {
              setLimitPrice(markPrice.toFixed(instrument.pricePrecision));
            }
          }}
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
          <span>{orderType === 'market' ? 'Live Mark Price' : 'Click book row to fill'}</span>
        </div>
        <div className="op-input-wrap">
          {orderType === 'market' ? (
            <input
              type="text"
              readOnly
              value={effectiveExecPrice > 0 ? `Market (~${formatPrice(effectiveExecPrice, instrument.pricePrecision)})` : 'Waiting for feed…'}
            />
          ) : (
            <input
              type="number"
              step={1 / 10 ** instrument.pricePrecision}
              min={0}
              placeholder={markPrice ? markPrice.toFixed(instrument.pricePrecision) : '0.00'}
              value={limitPrice}
              onChange={(e) => setLimitPrice(e.target.value)}
            />
          )}
          <span className="op-unit">USDT</span>
        </div>
      </div>

      <div className="op-field">
        <div className="op-label-row">
          <span>Size</span>
          <span className="num">Avail: {availNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT</span>
        </div>
        <div className="op-input-wrap">
          <input
            type="number"
            step={1 / 10 ** instrument.qtyPrecision}
            min={0}
            placeholder="0.00"
            value={sizeInput}
            onChange={(e) => setSizeInput(e.target.value)}
          />
          <span className="op-unit">{instrument.baseAsset}</span>
        </div>
        <div className="pct-row">
          {[0.25, 0.5, 0.75, 1].map((p) => (
            <button key={p} type="button" className="pct-btn" onClick={() => applyPercent(p)}>
              {Math.round(p * 100)}%
            </button>
          ))}
        </div>
      </div>

      <div className="op-summary num">
        <div>
          <span>Notional</span>
          <strong>{preview ? `${preview.notional.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT` : '—'}</strong>
        </div>
        <div>
          <span>Required Margin</span>
          <strong className={preview && !preview.canAfford ? 'down' : ''}>
            {preview ? `${preview.im.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT` : '—'}
          </strong>
        </div>
        <div>
          <span>Est. Liq (L / S)</span>
          <strong>
            {marginMode === 'cross'
              ? 'Shared pool'
              : preview
                ? `${preview.liqLong ? formatPrice(preview.liqLong, instrument.pricePrecision) : '—'} / ${preview.liqShort ? formatPrice(preview.liqShort, instrument.pricePrecision) : '—'}`
                : '—'}
          </strong>
        </div>
      </div>

      <div className="op-buttons">
        <button
          type="button"
          className="btn-long"
          disabled={disableButtons}
          onClick={() => handleSubmit('long')}
        >
          {orderType === 'market' ? 'Open Long' : 'Limit Long'}
        </button>
        <button
          type="button"
          className="btn-short"
          disabled={disableButtons}
          onClick={() => handleSubmit('short')}
        >
          {orderType === 'market' ? 'Open Short' : 'Limit Short'}
        </button>
      </div>
    </div>
  );
}
