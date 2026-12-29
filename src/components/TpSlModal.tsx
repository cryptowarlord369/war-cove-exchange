import { useState } from 'react';
import { X } from 'lucide-react';
import type { InstrumentConfig } from '../config/instruments';
import type { PositionView } from '../engine/types';
import { formatPrice } from '../utils/format';

interface TpSlModalProps {
  position: PositionView;
  instrument: InstrumentConfig;
  markPrice: string;
  submitting: boolean;
  onClose: () => void;
  onSave: (payload: { takeProfitPrice?: string; stopLossPrice?: string; closePct: number }) => Promise<string | null>;
  onCancelTpSl: () => Promise<void>;
}

export function TpSlModal({
  position,
  instrument,
  markPrice,
  submitting,
  onClose,
  onSave,
  onCancelTpSl,
}: TpSlModalProps) {
  const [tpInput, setTpInput] = useState<string>(
    position.tpSl?.takeProfitPrice ? Number(position.tpSl.takeProfitPrice).toFixed(instrument.pricePrecision) : ''
  );
  const [slInput, setSlInput] = useState<string>(
    position.tpSl?.stopLossPrice ? Number(position.tpSl.stopLossPrice).toFixed(instrument.pricePrecision) : ''
  );
  const [closePct, setClosePct] = useState<number>(position.tpSl?.closePct ?? 100);
  const [error, setError] = useState<string | null>(null);

  const hasExisting = Boolean(position.tpSl?.takeProfitPrice || position.tpSl?.stopLossPrice);
  const markNum = Number(markPrice);
  const liqNum = position.liqPrice ? Number(position.liqPrice) : null;

  async function handleSave() {
    setError(null);
    const err = await onSave({
      takeProfitPrice: tpInput.trim() || undefined,
      stopLossPrice: slInput.trim() || undefined,
      closePct,
    });
    if (err) setError(err);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="TP/SL Orders">
        <div className="modal-head">
          <div>
            <h3>Take-Profit / Stop-Loss</h3>
            <span className="modal-sub">
              {position.symbol} ·{' '}
              <span className={position.side === 'long' ? 'up' : 'down'}>{position.side.toUpperCase()}</span>{' '}
              · {position.mode.toUpperCase()} ({Number(position.qty).toFixed(instrument.qtyPrecision)})
            </span>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="lev-modal-body">
          <div className="lev-impact-box num">
            <div>
              <span>Entry / Mark</span>
              <strong>
                {formatPrice(Number(position.entryPrice), instrument.pricePrecision)} /{' '}
                {formatPrice(markNum, instrument.pricePrecision)} USDT
              </strong>
            </div>
            <div>
              <span>Liquidation Price</span>
              <strong style={{ color: liqNum ? 'var(--gold-bright)' : 'var(--text-muted)' }}>
                {liqNum ? `${formatPrice(liqNum, instrument.pricePrecision)} USDT` : '—'}
              </strong>
            </div>
          </div>

          <div className="op-field">
            <div className="op-label-row">
              <span>Take-Profit Price (optional)</span>
              <span>{position.side === 'long' ? 'Must be > Mark' : 'Must be < Mark'}</span>
            </div>
            <div className="op-input-wrap">
              <input
                type="number"
                step={1 / 10 ** instrument.pricePrecision}
                min={0}
                placeholder="Optional TP price"
                value={tpInput}
                onChange={(e) => {
                  setTpInput(e.target.value);
                  setError(null);
                }}
              />
              <span className="op-unit">USDT</span>
            </div>
          </div>

          <div className="op-field">
            <div className="op-label-row">
              <span>Stop-Loss Price (optional)</span>
              <span>
                {position.side === 'long'
                  ? liqNum
                    ? `Between Liq & Mark`
                    : 'Must be < Mark'
                  : liqNum
                    ? `Between Mark & Liq`
                    : 'Must be > Mark'}
              </span>
            </div>
            <div className="op-input-wrap">
              <input
                type="number"
                step={1 / 10 ** instrument.pricePrecision}
                min={0}
                placeholder="Optional SL price"
                value={slInput}
                onChange={(e) => {
                  setSlInput(e.target.value);
                  setError(null);
                }}
              />
              <span className="op-unit">USDT</span>
            </div>
          </div>

          <div className="op-field">
            <div className="op-label-row">
              <span>Close % on Trigger</span>
              <span className="num" style={{ color: 'var(--gold-bright)' }}>{closePct}%</span>
            </div>
            <div className="pct-row">
              {[25, 50, 75, 100].map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`pct-btn ${closePct === v ? 'active' : ''}`}
                  onClick={() => setClosePct(v)}
                >
                  {v}%
                </button>
              ))}
            </div>
          </div>

          {error && <div className="toast-inline error">{error}</div>}

          <div className="modal-actions" style={{ justifyContent: hasExisting ? 'space-between' : 'flex-end' }}>
            {hasExisting && (
              <button
                type="button"
                className="btn-secondary"
                style={{ borderColor: 'var(--down)', color: 'var(--down)' }}
                disabled={submitting}
                onClick={onCancelTpSl}
              >
                Cancel TP/SL
              </button>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn-secondary" onClick={onClose}>
                Close
              </button>
              <button type="button" className="btn-gold" disabled={submitting} onClick={handleSave}>
                {submitting ? 'Saving…' : 'Save TP/SL'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
