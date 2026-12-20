import { useState, type FormEvent } from 'react';
import { Shield, X } from 'lucide-react';
import type { BookState } from '../engine/types';
import { loginPlayer, registerPlayer } from '../services/api';

interface AuthModalProps {
  onClose: () => void;
  onAuthenticated: (book: BookState, isNew: boolean) => void;
}

export function AuthModal({ onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [displayName, setDisplayName] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === 'register'
          ? await registerPlayer(displayName.trim(), pin)
          : await loginPlayer(displayName.trim(), pin);
      onAuthenticated(res.book, mode === 'register');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Player Profile">
        <div className="modal-head">
          <div>
            <h3>Player Profile</h3>
            <span className="modal-sub">Display name + PIN only · Starts at 10,000 USDT</span>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form className="lev-modal-body" onSubmit={handleSubmit}>
          <div className="op-tabs">
            <button
              type="button"
              className={`op-tab ${mode === 'register' ? 'active' : ''}`}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
            >
              Create Player
            </button>
            <button
              type="button"
              className={`op-tab ${mode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              Sign In
            </button>
          </div>

          <div className="op-field">
            <label className="op-label-row" htmlFor="player-name">
              <span>Display Name</span>
              <span>2–24 chars</span>
            </label>
            <div className="op-input-wrap">
              <input
                id="player-name"
                type="text"
                autoComplete="username"
                placeholder="e.g. Pops"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="op-field">
            <label className="op-label-row" htmlFor="player-pin">
              <span>PIN / Password</span>
              <span>Stored hashed (4–32 chars)</span>
            </label>
            <div className="op-input-wrap">
              <input
                id="player-pin"
                type="password"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                placeholder="4+ digit PIN or password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="beginner-privacy-note">
            <Shield size={13} color="#d4af37" style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong>No email, no personal info, no KYC.</strong> This login only saves your simulated paper book between visits and ranks your name on the scoreboard.
            </span>
          </div>

          {error && <div className="toast-inline error">{error}</div>}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-gold" disabled={busy}>
              {busy ? 'Please wait…' : mode === 'register' ? 'Create Book (10,000 USDT)' : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
