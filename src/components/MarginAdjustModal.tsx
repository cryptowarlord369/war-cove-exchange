import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { InstrumentConfig } from '../config/instruments';
import { calcMarginAdjustPreview } from '../engine/math';
import type { PositionView } from '../engine/types';
import { formatPrice } from '../utils/format';

interface MarginAdjustModalProps {
  position: PositionView;
  instrument: InstrumentConfig;
  availableBalance: string;
  markPrice: string;
  onClose: () => void;
  onConfirm: (deltaUsdt: string) => Promise<void>;
  submitting: boolean;
}

/**
 * Isolated-only Add / Reduce Margin modal (Bitunix behavior).
 * Quantity, entry price, and displayed leverage setting remain unchanged.
 */
export function MarginAdjustModal({
  position,
  instrument,
  availableBalance,
  markPrice,
  onClose,
  onConfirm,
  submitting,
}: MarginAdjustModalProps) {
  const [action, setAction] = useState<'add' | 'reduce'>('add');
  const [amountInput, setAmountInput] = useState<string>('');

  const signedDelta = useMemo(() => {
    const num = Number(amountInput);
    if (!amountInput.trim() || !Number.isFinite(num) || num <= 0) return '0';
    return action === 'add' ? amountInput.trim() : `-${amountInput.trim()}`;
  }, [action, amountInput]);

  const preview = useMemo(
    () => calcMarginAdjustPreview(position, signedDelta, markPrice, availableBalance),
    [availableBalance, markPrice, position, signedDelta]
  );

  const deltaNum = Number(preview.marginDelta);
  const maxVal = action === 'add' ? preview.maxAddable : preview.maxReducible;

  function handleFillMax() {
    const n = Number(maxVal);
    if (!Number.isFinite(n) || n <= 0) return;
    // Floor to 2 decimals cleanly for UI input while keeping under exact max
    const floored = Math.floor(n * 100) / 100;
    setAmountInput(floored > 0 ? floored.toFixed(2) : maxVal);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Adjust Isolated Margin"
      >
        <div className="modal-head">
          <div>
            <h3>Adjust Isolated Margin</h3>
            <span className="modal-sub">
              {position.symbol} ·{' '}
              <span className={position.side === 'long' ? 'up' : 'down'}>
                {position.side.toUpperCase()}
              </span>{' '}
              · {position.leverage}x ISOLATED
            </span>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="lev-modal-body">
          <div className="op-tabs">
            <button
              type="button"
              className={`op-tab ${action === 'add' ? 'active' : ''}`}
              onClick={() => {
                setAction('add');
                setAmountInput('');
              }}
            >
              Add Margin
            </button>
            <button
              type="button"
              className={`op-tab ${action === 'reduce' ? 'active' : ''}`}
              onClick={() => {
                setAction('reduce');
                setAmountInput('');
              }}
            >
              Reduce Margin
            </button>
          </div>

          <div className="op-field">
            <div className="op-label-row">
              <span>Amount (USDT)</span>
              <span className="num">
                {action === 'add' ? 'Max addable' : 'Max reducible'}:{' '}
                <strong style={{ color: 'var(--gold-bright)' }}>
                  {Number(maxVal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT
                </strong>
              </span>
            </div>
            <div className="op-input-wrap">
              <input
                type="number"
                min={0}
                step="1"
                placeholder="0.00"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
              />
              <button type="button" className="pct-btn max-inline-btn" onClick={handleFillMax}>
                Max
              </button>
              <span className="op-unit">USDT</span>
            </div>
          </div>

          <div className="lev-impact-box num">
            <div>
              <span>Margin Assigned</span>
              <strong>
                {Number(preview.oldMargin).toFixed(2)} → {Number(preview.newMargin).toFixed(2)} USDT
              </strong>
            </div>
            <div>
              <span>Maintenance Margin (0.5%)</span>
              <strong>{Number(preview.maintenanceMargin).toFixed(2)} USDT</strong>
            </div>
            <div>
              <span>Available Balance Effect</span>
              <strong className={deltaNum > 0 ? 'down' : deltaNum < 0 ? 'up' : ''}>
                {deltaNum > 0
                  ? `-${deltaNum.toFixed(2)} USDT (adds margin)`
                  : deltaNum < 0
                    ? `+${Math.abs(deltaNum).toFixed(2)} USDT (releases margin)`
                    : '0.00 USDT'}
              </strong>
            </div>
            <div>
              <span>Est. Liq Price</span>
              <strong>
                {preview.oldLiqPrice
                  ? formatPrice(Number(preview.oldLiqPrice), instrument.pricePrecision)
                  : '—'}
                {' → '}
                {preview.newLiqPrice
                  ? formatPrice(Number(preview.newLiqPrice), instrument.pricePrecision)
                  : '—'}
              </strong>
            </div>
          </div>

          {!preview.allowed && preview.rejectCode !== 'NO_CHANGE' && (
            <div className="toast-inline error">{preview.rejectReason}</div>
          )}

          <div className="beginner-privacy-note">
            <span>
              <strong>Isolated only:</strong> Quantity ({Number(position.qty).toFixed(instrument.qtyPrecision)}{' '}
              {instrument.baseAsset}), entry price, and displayed leverage ({position.leverage}x) stay
              unchanged. Reducing cannot drop below maintenance margin.
            </span>
          </div>

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-gold"
              disabled={!preview.allowed || submitting}
              onClick={() => onConfirm(signedDelta)}
            >
              {submitting
                ? 'Updating…'
                : action === 'add'
                  ? 'Confirm Add'
                  : 'Confirm Reduce'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
