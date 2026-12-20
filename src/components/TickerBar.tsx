import { ENABLED_INSTRUMENTS, type InstrumentConfig } from '../config/instruments';
import type { TickerSnapshot } from '../services/bitunix';
import { formatCompactUsdt, formatPrice, formatSignedPct } from '../utils/format';

interface TickerBarProps {
  activeInstrument: InstrumentConfig;
  tickers: Record<string, TickerSnapshot>;
  onSelectSymbol: (symbol: string) => void;
}

export function TickerBar({ activeInstrument, tickers, onSelectSymbol }: TickerBarProps) {
  const active = tickers[activeInstrument.symbol];
  const change = active?.changePct24h ?? 0;
  const changeClass = change >= 0 ? 'up' : 'down';

  return (
    <section className="ticker-bar" aria-label="Market ticker">
      <div className="pair-pills" role="tablist" aria-label="Instruments">
        {ENABLED_INSTRUMENTS.map((inst) => {
          const isActive = inst.symbol === activeInstrument.symbol;
          return (
            <button
              key={inst.symbol}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`pair-pill ${isActive ? 'active' : ''}`}
              onClick={() => onSelectSymbol(inst.symbol)}
            >
              <span className="pair-pill-top">
                {inst.baseAsset}
                <span style={{ opacity: 0.65, fontWeight: 500 }}>/USDT</span>
              </span>
              <span className="pair-pill-sub num">{inst.maxLeverage}x MAX</span>
            </button>
          );
        })}
      </div>

      <div className="ticker-main-price">
        <span className={`ticker-price-big num ${changeClass}`}>
          {formatPrice(active?.lastPrice, activeInstrument.pricePrecision)}
        </span>
        <span className="ticker-pair-cap">
          {activeInstrument.symbol} Perp · {activeInstrument.assetClass}
        </span>
      </div>

      <div className="ticker-stats">
        <div className="ticker-stat">
          <span className="ticker-stat-label">Mark Price</span>
          <span className="ticker-stat-val num">
            {formatPrice(active?.markPrice, activeInstrument.pricePrecision)}
          </span>
        </div>
        <div className="ticker-stat">
          <span className="ticker-stat-label">24h Change</span>
          <span className={`ticker-stat-val num ${changeClass}`}>
            {formatSignedPct(active?.changePct24h)}
          </span>
        </div>
        <div className="ticker-stat">
          <span className="ticker-stat-label">24h High</span>
          <span className="ticker-stat-val num">
            {formatPrice(active?.high24h, activeInstrument.pricePrecision)}
          </span>
        </div>
        <div className="ticker-stat">
          <span className="ticker-stat-label">24h Low</span>
          <span className="ticker-stat-val num">
            {formatPrice(active?.low24h, activeInstrument.pricePrecision)}
          </span>
        </div>
        <div className="ticker-stat">
          <span className="ticker-stat-label">24h Vol (USDT)</span>
          <span className="ticker-stat-val num">{formatCompactUsdt(active?.quoteVol24h)}</span>
        </div>
        {active?.indexPrice !== undefined && (
          <div className="ticker-stat">
            <span className="ticker-stat-label">Index Price</span>
            <span className="ticker-stat-val num">
              {formatPrice(active.indexPrice, activeInstrument.pricePrecision)}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
