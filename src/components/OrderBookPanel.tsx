import type { InstrumentConfig } from '../config/instruments';
import type { OrderBookSnapshot } from '../services/bitunix';
import { formatPrice, formatQty } from '../utils/format';

interface OrderBookPanelProps {
  instrument: InstrumentConfig;
  book: OrderBookSnapshot | null;
  lastPrice?: number;
  changePct24h?: number;
  onPickPrice?: (price: string) => void;
}

export function OrderBookPanel({ instrument, book, lastPrice, changePct24h, onPickPrice }: OrderBookPanelProps) {
  const visibleCount = 7;
  const asksAsc = book ? book.asks.slice(0, visibleCount) : [];
  const asksDisplay = [...asksAsc].reverse();
  const bidsDisplay = book ? book.bids.slice(0, visibleCount) : [];

  const maxAskTotal = asksAsc.length > 0 ? asksAsc[asksAsc.length - 1].total : 1;
  const maxBidTotal = bidsDisplay.length > 0 ? bidsDisplay[bidsDisplay.length - 1].total : 1;
  const midClass = (changePct24h ?? 0) >= 0 ? 'up' : 'down';

  return (
    <div className="panel orderbook-panel">
      <div className="panel-header">
        <span>Order Book</span>
        <span style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 500 }}>Bitunix Depth</span>
      </div>

      <div className="ob-col-heads">
        <span>Price (USDT)</span>
        <span>Size ({instrument.baseAsset})</span>
        <span>Total ({instrument.baseAsset})</span>
      </div>

      <div className="ob-list asks">
        {asksDisplay.length === 0 ? (
          <div style={{ padding: '12px', color: 'var(--text-muted)', fontSize: 11, textAlign: 'center' }}>
            Waiting for asks…
          </div>
        ) : (
          asksDisplay.map((level) => {
            const pct = Math.min(100, (level.total / Math.max(maxAskTotal, 1e-9)) * 100);
            const priceStr = level.price.toFixed(instrument.pricePrecision);
            return (
              <div
                key={`a-${level.price}`}
                className="ob-row ask num clickable"
                title={`Click to use ${priceStr} as Limit price`}
                onClick={() => onPickPrice?.(priceStr)}
              >
                <div className="ob-row-bar" style={{ width: `${pct}%` }} />
                <span className="ob-price">{formatPrice(level.price, instrument.pricePrecision)}</span>
                <span>{formatQty(level.qty, instrument.qtyPrecision)}</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {formatQty(level.total, instrument.qtyPrecision)}
                </span>
              </div>
            );
          })
        )}
      </div>

      <div className="ob-spread">
        <span className={`ob-mid-price num ${midClass}`}>
          {formatPrice(lastPrice ?? book?.bids[0]?.price, instrument.pricePrecision)}
        </span>
        <span className="ob-spread-val num">
          Spread {book ? formatPrice(book.spread, instrument.pricePrecision) : '—'} (
          {book ? `${book.spreadPct.toFixed(3)}%` : '—'})
        </span>
      </div>

      <div className="ob-list bids">
        {bidsDisplay.length === 0 ? (
          <div style={{ padding: '12px', color: 'var(--text-muted)', fontSize: 11, textAlign: 'center' }}>
            Waiting for bids…
          </div>
        ) : (
          bidsDisplay.map((level) => {
            const pct = Math.min(100, (level.total / Math.max(maxBidTotal, 1e-9)) * 100);
            const priceStr = level.price.toFixed(instrument.pricePrecision);
            return (
              <div
                key={`b-${level.price}`}
                className="ob-row bid num clickable"
                title={`Click to use ${priceStr} as Limit price`}
                onClick={() => onPickPrice?.(priceStr)}
              >
                <div className="ob-row-bar" style={{ width: `${pct}%` }} />
                <span className="ob-price">{formatPrice(level.price, instrument.pricePrecision)}</span>
                <span>{formatQty(level.qty, instrument.qtyPrecision)}</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {formatQty(level.total, instrument.qtyPrecision)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
