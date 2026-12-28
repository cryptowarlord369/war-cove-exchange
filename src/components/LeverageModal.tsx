import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { InstrumentConfig } from '../config/instruments';
import { calcLeverageChangePreview } from '../engine/math';
import type { PositionView } from '../engine/types';
import { formatPrice } from '../utils/format';

interface LeverageModalProps {
  position: PositionView;
  instrument: InstrumentConfig;
  availableBalance: string;
  markPrice: string;
  onClose: () => void;
  onConfirm: (newLeverage: number) => Promise<void>;
  submitting: boolean;
}

export function LeverageModal({
  position,
  instrument,
  availableBalance,
  markPrice,
  onClose,
  onConfirm,
  submitting,
}: LeverageModalProps) {
  const [targetLev, setTargetLev] = useState<number>(position.leverage);

  const preview = useMemo(
    () =>
      calcLeverageChangePreview(
        position,
        targetLev,
        markPrice,
        availableBalance,
        instrument
      ),
    [availableBalance, instrument, markPrice, position, targetLev]
  );

  const deltaNum = Number(preview.marginDelta);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Adjust Leverage">
        <div className="modal-head">
          <div>
            <h3>Adjust Leverage</h3>
            <span className="modal-sub">
              {position.symbol} · <span className={position.side === 'long' ? 'up' : 'down'}>{position.side.toUpperCase()}</span> · {position.mode.toUpperCase()}
            </span>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="lev-modal-body">
          <div className="op-field">
            <div className="op-label-row">
              <span>Current: <strong className="num">{position.leverage}x</strong></span>
              <span>Target: <strong className="num" style={{ color: 'var(--gold-bright)' }}>{targetLev}x</strong> (max {instrument.maxLeverage}x)</span>
            </div>
            <input
              type="range"
              className="op-slider"
              min={instrument.minLeverage}
              max={instrument.maxLeverage}
              step={1}
              value={targetLev}
              onChange={(e) => setTargetLev(Number(e.target.value))}
            />
            <div className="lev-presets">
              {[1, 5, 10, 20, 50, 75, 100]
                .filter((v) => v <= instrument.maxLeverage)
                .map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`pct-btn ${targetLev === v ? 'active' : ''}`}
                    onClick={() => setTargetLev(v)}
                  >
                    {v}x
                  </button>
                ))}
            </div>
          </div>

          <div className="lev-impact-box num">
            <div>
              <span>Margin Assigned</span>
              <strong>{Number(preview.oldMargin).toFixed(2)} → {Number(preview.newMargin).toFixed(2)} USDT</strong>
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
                {position.mode === 'cross'
                  ? 'Shared cross pool (unchanged equity)'
                  : `${position.liqPrice ? formatPrice(Number(position.liqPrice), instrument.pricePrecision) : '—'} → ${preview.newLiqPrice ? formatPrice(Number(preview.newLiqPrice), instrument.pricePrecision) : '—'}`}
              </strong>
            </div>
          </div>

          {!preview.allowed && preview.rejectCode !== 'NO_CHANGE' && (
            <div className="toast-inline error">{preview.rejectReason}</div>
          )}

          <div className="beginner-privacy-note">
            <span>
              <strong>Real exchange rule:</strong> Lowering leverage <em>adds real USDT</em> from your available balance to push liquidation away. Raising leverage <em>releases USDT</em> back and brings liquidation closer.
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
              onClick={() => onConfirm(targetLev)}
            >
              {submitting ? 'Updating…' : `Confirm ${targetLev}x`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
