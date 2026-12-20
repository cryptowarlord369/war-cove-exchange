import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Trophy, X } from 'lucide-react';
import type { MarkPriceMap } from '../engine/types';
import { fetchScoreboard, type ScoreboardEntry } from '../services/api';

type SortKey = 'totalEquity' | 'realizedPnL' | 'openUPnL' | 'openPositionCount';

interface ScoreboardModalProps {
  markPrices: MarkPriceMap;
  activeBookId: string;
  onClose: () => void;
}

function fmtMoney(val: string): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtSigned(val: string): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${n >= 0 ? '+' : ''}${fmtMoney(val)}`;
}

export function ScoreboardModal({ markPrices, activeBookId, onClose }: ScoreboardModalProps) {
  const [entries, setEntries] = useState<ScoreboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>('totalEquity');

  async function load() {
    setLoading(true);
    try {
      const rows = await fetchScoreboard(markPrices);
      setEntries(rows);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sorted = useMemo(() => {
    const copy = [...entries];
    copy.sort((a, b) => Number(b[sortKey]) - Number(a[sortKey]));
    return copy.map((e, i) => ({ ...e, displayRank: i + 1 }));
  }, [entries, sortKey]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card modal-wide"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Unified Scoreboard"
      >
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Trophy size={18} color="#d4af37" />
            <div>
              <h3>Unified Scoreboard</h3>
              <span className="modal-sub">All AI house books & human players ranked together (USDT)</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" className="row-btn" onClick={load} title="Refresh live rankings">
              <RefreshCw size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              Refresh
            </button>
            <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="sb-sort-bar">
          <span>Rank by:</span>
          {(
            [
              ['totalEquity', 'Total Equity'],
              ['realizedPnL', 'Realized P&L'],
              ['openUPnL', 'Open uPnL'],
              ['openPositionCount', 'Positions'],
            ] as [SortKey, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`mode-pill ${sortKey === key ? 'active' : ''}`}
              onClick={() => setSortKey(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="table-scroll" style={{ maxHeight: 420 }}>
          {loading && entries.length === 0 ? (
            <div className="empty-state">Loading rankings…</div>
          ) : (
            <table className="wc-table num">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Player / Book</th>
                  <th>Type</th>
                  <th style={{ textAlign: 'right' }}>Wallet Balance</th>
                  <th style={{ textAlign: 'right' }}>Realized P&L</th>
                  <th style={{ textAlign: 'right' }}>Open uPnL</th>
                  <th style={{ textAlign: 'right' }}>Total Equity</th>
                  <th style={{ textAlign: 'right' }}>Positions</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => {
                  const rPnl = Number(row.realizedPnL);
                  const uPnl = Number(row.openUPnL);
                  const isActive = row.id === activeBookId;
                  return (
                    <tr key={row.id} className={isActive ? 'sb-active-row' : ''}>
                      <td>
                        <span className={`rank-badge ${row.displayRank === 1 ? 'top' : ''}`}>
                          #{row.displayRank}
                        </span>
                      </td>
                      <td style={{ fontFamily: 'var(--font-ui)', fontWeight: 700 }}>
                        {row.displayName}
                        {isActive && <span className="you-pill">ACTIVE</span>}
                      </td>
                      <td>
                        <span className={`kind-badge ${row.kind}`}>
                          {row.kind === 'human' ? 'HUMAN' : 'AI'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>{fmtMoney(row.walletBalance)}</td>
                      <td style={{ textAlign: 'right' }} className={rPnl > 0 ? 'up' : rPnl < 0 ? 'down' : ''}>
                        {fmtSigned(row.realizedPnL)}
                      </td>
                      <td style={{ textAlign: 'right' }} className={uPnl > 0 ? 'up' : uPnl < 0 ? 'down' : ''}>
                        {fmtSigned(row.openUPnL)}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--gold-bright)' }}>
                        {fmtMoney(row.totalEquity)} USDT
                      </td>
                      <td style={{ textAlign: 'right' }}>{row.openPositionCount}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
