import { LogOut, Shield, Trophy, User, Volume2, VolumeX, Wallet } from 'lucide-react';
import { IS_STATIC_PAGES, type BookListItem } from '../services/api';

interface HeaderProps {
  feedStatus: 'connecting' | 'live' | 'reconnecting' | 'error';
  activeNav: 'trade' | 'scoreboard';
  onOpenScoreboard: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  signedInName: string | null;
  books: BookListItem[];
  activeBookId: string;
  onSelectBook: (bookId: string) => void;
  availableUsdt?: string;
  equityUsdt?: string;
}

const STATUS_LABEL: Record<HeaderProps['feedStatus'], string> = {
  connecting: 'CONNECTING',
  live: 'LIVE · BITUNIX',
  reconnecting: 'RECONNECTING',
  error: 'FEED ERROR',
};

function fmtUsdt(val?: string): string {
  if (!val) return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function Header({
  feedStatus,
  activeNav,
  onOpenScoreboard,
  onOpenAuth,
  onLogout,
  soundEnabled,
  onToggleSound,
  signedInName,
  books,
  activeBookId,
  onSelectBook,
  availableUsdt,
  equityUsdt,
}: HeaderProps) {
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
          {IS_STATIC_PAGES ? 'Paper · Browser Save' : 'Paper · USDT'}
        </span>
      </div>

      <nav className="wc-nav" aria-label="Primary">
        <button
          type="button"
          className={`wc-nav-btn ${activeNav === 'trade' ? 'active' : ''}`}
        >
          Trade
        </button>
        <button
          type="button"
          className={`wc-nav-btn ${activeNav === 'scoreboard' ? 'active' : ''}`}
          onClick={onOpenScoreboard}
        >
          <Trophy size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
          Scoreboard
        </button>
      </nav>

      <div className="wc-header-right">
        {books.length > 0 && (
          <label className="book-select-wrap" title="Active trading book">
            <span className="book-select-label">Book</span>
            <select
              className="book-select"
              value={activeBookId}
              onChange={(e) => onSelectBook(e.target.value)}
            >
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.displayName} ({b.kind.toUpperCase()})
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="wallet-chip">
          <Wallet size={13} color="#d4af37" />
          <span>Equity:</span>
          <strong className="num">{fmtUsdt(equityUsdt)}</strong>
          <span style={{ opacity: 0.5 }}>|</span>
          <span>Avail:</span>
          <strong className="num">{fmtUsdt(availableUsdt)} USDT</strong>
        </div>
        {signedInName ? (
          <button type="button" className="auth-btn signed-in" onClick={onLogout} title="Sign out of player profile">
            <User size={12} />
            <span>{signedInName}</span>
            <LogOut size={12} style={{ opacity: 0.75 }} />
          </button>
        ) : (
          <button type="button" className="auth-btn" onClick={onOpenAuth}>
            <User size={12} />
            <span>Player Login</span>
          </button>
        )}
        <button
          type="button"
          className={`sound-toggle-btn ${soundEnabled ? 'on' : 'off'}`}
          onClick={onToggleSound}
          title={soundEnabled ? 'Trade sounds ON (click to mute)' : 'Trade sounds muted (click to enable)'}
          aria-label={soundEnabled ? 'Mute trade sounds' : 'Enable trade sounds'}
          aria-pressed={soundEnabled}
        >
          {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>
        <div className={`feed-badge ${feedStatus}`}>
          <span className="feed-dot" />
          <span>{STATUS_LABEL[feedStatus]}</span>
        </div>
      </div>
    </header>
  );
}
