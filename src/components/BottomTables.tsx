import { useState } from 'react';
import type { InstrumentConfig } from '../config/instruments';
import { EnginePreviewPanel } from './EnginePreviewPanel';

type TabId = 'engine' | 'positions' | 'orders' | 'history' | 'ledger';

const TABS: { id: TabId; label: string }[] = [
  { id: 'engine', label: 'Engine Check (Phase 2)' },
  { id: 'positions', label: 'Positions (0)' },
  { id: 'orders', label: 'Open Orders (0)' },
  { id: 'history', label: 'Trade History' },
  { id: 'ledger', label: 'Margin Ledger' },
];

interface BottomTablesProps {
  instrument: InstrumentConfig;
  markPrice?: number;
}

export function BottomTables({ instrument, markPrice }: BottomTablesProps) {
  const [tab, setTab] = useState<TabId>('engine');

  return (
    <div className="panel bottom-panel">
      <div className="bottom-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`bottom-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'engine' ? (
        <EnginePreviewPanel instrument={instrument} markPrice={markPrice} />
      ) : (
        <div className="empty-state">
          {tab === 'positions' && (
            <>
              <strong>No open positions</strong>
              <span>Hedge Mode positions (separate Long & Short rows) wire up in Phase 3.</span>
            </>
          )}
          {tab === 'orders' && (
            <>
              <strong>No open limit orders</strong>
              <span>Resting limit orders reserve initial margin from available USDT balance.</span>
            </>
          )}
          {tab === 'history' && (
            <>
              <strong>No closed trades yet</strong>
              <span>Realized P&L and liquidation settlements will appear here.</span>
            </>
          )}
          {tab === 'ledger' && (
            <>
              <strong>Margin ledger engine verified</strong>
              <span>Every USDT margin lock, release, and leverage adjustment is audited in src/engine/engine.ts.</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
