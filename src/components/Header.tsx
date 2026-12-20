import { Shield, Trophy, Wallet } from 'lucide-react';

interface HeaderProps {
  feedStatus: 'connecting' | 'live' | 'reconnecting' | 'error';
  activeNav: 'trade' | 'scoreboard';
  onNavChange: (nav: 'trade' | 'scoreboard') => void;
}

const STATUS_LABEL: Record<HeaderProps['feedStatus'], string> = {
  connecting: 'CONNECTING',
  live: 'LIVE · BITUNIX',
  reconnecting: 'RECONNECTING',
  error: 'FEED ERROR',
};

export function Header({ feedStatus, activeNav, onNavChange }: HeaderProps) {
  return (
    <header className="wc-header">
      <div className="wc-brand">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 2L20.5 6V12.2C20.5 17.2 16.9 20.8 12 22C7.1 20.8 3.5 17.2 3.5 12.2V6L12 2Z"
            stroke="#d4af37"
            strokeWidth="1.8"
            fill="rgba(212,175,55,0.14)"
          />
          <path d="M7.5 9L9.8 15.5L12 10.5L14.2 15.5L16.5 9" stroke="#ebc95e" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="wc-wordmark">WAR COVE EXCHANGE</span>
        <span className="wc-subtag">
          <Shield size={10} style={{ verticalAlign: '-1px', marginRight: 4 }} />
          Paper · USDT
        </span>
      </div>

      <nav className="wc-nav" aria-label="Primary">
        <button
          type="button"
          className={`wc-nav-btn ${activeNav === 'trade' ? 'active' : ''}`}
          onClick={() => onNavChange('trade')}
        >
          Trade
        </button>
        <button
          type="button"
          className={`wc-nav-btn ${activeNav === 'scoreboard' ? 'active' : ''}`}
          onClick={() => onNavChange('scoreboard')}
          disabled
          title="Unlocks in Phase 4"
        >
          <Trophy size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
          Scoreboard
        </button>
      </nav>

      <div className="wc-header-right">
        <div className="wallet-chip">
          <Wallet size={13} color="#d4af37" />
          <span>Start Book:</span>
          <strong className="num">10,000.00 USDT</strong>
        </div>
        <div className={`feed-badge ${feedStatus}`}>
          <span className="feed-dot" />
          <span>{STATUS_LABEL[feedStatus]}</span>
        </div>
      </div>
    </header>
  );
}
