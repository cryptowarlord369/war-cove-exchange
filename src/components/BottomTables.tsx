import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { getInstrument, type InstrumentConfig } from '../config/instruments';
import type { BookState, PositionView } from '../engine/types';
import { formatPrice } from '../utils/format';
import { EnginePreviewPanel } from './EnginePreviewPanel';

type TabId = 'positions' | 'orders' | 'history' | 'ledger' | 'engine';

interface BottomTablesProps {
  instrument: InstrumentConfig;
  markPrice?: number;
  book: BookState | null;
  positionViews: PositionView[];
  onAdjustLeverageClick: (pos: PositionView) => void;
  onAdjustMarginClick: (pos: PositionView) => void;
  onTpSlClick: (pos: PositionView) => void;
  onPartialClose: (pos: PositionView, pct: number) => Promise<void>;
  onClosePosition: (pos: PositionView) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
}

function fmtSigned(val: string | number): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${n >= 0 ? '+' : ''}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtTime(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function BottomTables({
  instrument,
  markPrice,
  book,
  positionViews,
  onAdjustLeverageClick,
  onAdjustMarginClick,
  onTpSlClick,
  onPartialClose,
  onClosePosition,
  onCancelOrder,
}: BottomTablesProps) {
  const [tab, setTab] = useState<TabId>('positions');

  const openOrders = book?.openOrders ?? [];
  const trades = book?.trades ?? [];
  const ledger = book?.ledger ?? [];

  const tabs: { id: TabId; label: string }[] = [
    { id: 'positions', label: `Positions (${positionViews.length})` },
    { id: 'orders', label: `Open Orders (${openOrders.length})` },
    { id: 'history', label: `Trade History (${trades.length})` },
    { id: 'ledger', label: `Margin Ledger (${ledger.length})` },
    { id: 'engine', label: 'Engine Check' },
  ];

  return (
    <div className="panel bottom-panel">
      <div className="bottom-tabs" role="tablist">
        {tabs.map((t) => (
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

      {tab === 'positions' && (
        positionViews.length === 0 ? (
          <div className="empty-state">
            <strong>No open positions</strong>
            <span>Place a Market or Limit order on the right to open a Hedge Mode position (separate Long & Short rows).</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="wc-table num">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Mode</th>
                  <th>Size</th>
                  <th>Entry</th>
                  <th>Mark</th>
                  <th>Leverage</th>
                  <th>Margin (USDT)</th>
                  <th>Liq Price</th>
                  <th>TP / SL</th>
                  <th>uPnL (ROE%)</th>
                  <th style={{ textAlign: 'right' }}>% Close / Action</th>
                </tr>
              </thead>
              <tbody>
                {positionViews.map((p) => {
                  const inst = getInstrument(p.symbol) ?? instrument;
                  const upnlNum = Number(p.uPnL);
                  return (
                    <tr key={p.id}>
                      <td style={{ fontFamily: 'var(--font-ui)', fontWeight: 700 }}>{p.symbol}</td>
                      <td>
                        <span className={`side-pill ${p.side}`}>{p.side.toUpperCase()}</span>
                      </td>
                      <td>
                        <span className="mode-badge">{p.mode.toUpperCase()}</span>
                      </td>
                      <td>{Number(p.qty).toFixed(inst.qtyPrecision)}</td>
                      <td>{formatPrice(Number(p.entryPrice), inst.pricePrecision)}</td>
                      <td>{formatPrice(Number(p.markPrice), inst.pricePrecision)}</td>
                      <td>
                        <button
                          type="button"
                          className="lev-edit-btn num"
                          onClick={() => onAdjustLeverageClick(p)}
                          title="Adjust leverage (moves real margin)"
                        >
                          {p.leverage}x <SlidersHorizontal size={11} />
                        </button>
                      </td>
                      <td>
                        <span className="margin-cell">
                          {Number(p.margin).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          {p.mode === 'isolated' && (
                            <button
                              type="button"
                              className="margin-edit-btn"
                              onClick={() => onAdjustMarginClick(p)}
                              title="Add or reduce isolated margin (qty & entry unchanged)"
                            >
                              ±
                            </button>
                          )}
                        </span>
                      </td>
                      <td style={{ color: p.liqPrice ? 'var(--gold-bright)' : 'var(--text-muted)' }}>
                        {p.liqPrice ? formatPrice(Number(p.liqPrice), inst.pricePrecision) : '—'}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`tpsl-btn num ${p.tpSl ? 'active' : ''}`}
                          onClick={() => onTpSlClick(p)}
                          title="Set, edit, or cancel Take-Profit / Stop-Loss"
                        >
                          {p.tpSl ? (
                            <>
                              <span className="up">
                                {p.tpSl.takeProfitPrice ? formatPrice(Number(p.tpSl.takeProfitPrice), inst.pricePrecision) : '—'}
                              </span>
                              <span style={{ opacity: 0.45 }}> / </span>
                              <span className="down">
                                {p.tpSl.stopLossPrice ? formatPrice(Number(p.tpSl.stopLossPrice), inst.pricePrecision) : '—'}
                              </span>
                            </>
                          ) : (
                            'TP/SL'
                          )}
                        </button>
                      </td>
                      <td className={upnlNum >= 0 ? 'up' : 'down'}>
                        {fmtSigned(p.uPnL)} ({Number(p.roePct) >= 0 ? '+' : ''}{p.roePct}%)
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <span className="pct-close-group" role="group" aria-label="% Close">
                          {[25, 50, 75].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              className="pct-close-btn"
                              onClick={() => onPartialClose(p, pct)}
                              title={`Close ${pct}% at live mark price`}
                            >
                              {pct}
                            </button>
                          ))}
                        </span>
                        <button
                          type="button"
                          className="row-btn close"
                          onClick={() => onClosePosition(p)}
                          title="Close full position at mark price"
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === 'orders' && (
        openOrders.length === 0 ? (
          <div className="empty-state">
            <strong>No open limit orders</strong>
            <span>Limit orders reserve initial margin from your available USDT balance until filled or cancelled.</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="wc-table num">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Mode</th>
                  <th>Limit Price</th>
                  <th>Size</th>
                  <th>Leverage</th>
                  <th>Reserved Margin</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {openOrders.map((o) => {
                  const inst = getInstrument(o.symbol) ?? instrument;
                  return (
                    <tr key={o.id}>
                      <td style={{ fontFamily: 'var(--font-ui)', fontWeight: 700 }}>{o.symbol}</td>
                      <td>
                        <span className={`side-pill ${o.side}`}>{o.side.toUpperCase()}</span>
                      </td>
                      <td>
                        <span className="mode-badge">{o.mode.toUpperCase()}</span>
                      </td>
                      <td>{formatPrice(Number(o.limitPrice), inst.pricePrecision)}</td>
                      <td>{Number(o.qty).toFixed(inst.qtyPrecision)}</td>
                      <td>{o.leverage}x</td>
                      <td>{Number(o.reservedMargin).toFixed(2)} USDT</td>
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="row-btn close" onClick={() => onCancelOrder(o.id)}>
                          Cancel
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === 'history' && (
        trades.length === 0 ? (
          <div className="empty-state">
            <strong>No trades yet</strong>
            <span>Opens, adds, closes, and liquidations appear here with realized P&L.</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="wc-table num">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Symbol</th>
                  <th>Action</th>
                  <th>Side</th>
                  <th>Mode</th>
                  <th>Price</th>
                  <th>Size</th>
                  <th>Realized P&L</th>
                </tr>
              </thead>
              <tbody>
                {trades.slice(0, 60).map((t) => {
                  const inst = getInstrument(t.symbol) ?? instrument;
                  const r = Number(t.realizedPnL);
                  return (
                    <tr key={t.id}>
                      <td>{fmtTime(t.timestamp)}</td>
                      <td style={{ fontFamily: 'var(--font-ui)', fontWeight: 600 }}>{t.symbol}</td>
                      <td style={{ fontFamily: 'var(--font-ui)', textTransform: 'uppercase', fontSize: 10 }}>
                        {t.action.replace('_', ' ')}
                      </td>
                      <td>
                        <span className={`side-pill ${t.side}`}>{t.side.toUpperCase()}</span>
                      </td>
                      <td>
                        <span className="mode-badge">{t.mode.toUpperCase()}</span>
                      </td>
                      <td>{formatPrice(Number(t.price), inst.pricePrecision)}</td>
                      <td>{Number(t.qty).toFixed(inst.qtyPrecision)}</td>
                      <td className={r > 0 ? 'up' : r < 0 ? 'down' : ''}>
                        {r === 0 ? '0.00' : `${fmtSigned(t.realizedPnL)} USDT`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === 'ledger' && (
        ledger.length === 0 ? (
          <div className="empty-state">
            <strong>No margin movements yet</strong>
            <span>Every USDT lock, release, leverage adjustment, and liquidation is logged here.</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="wc-table num">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Type</th>
                  <th>Wallet Δ</th>
                  <th>Avail Δ</th>
                  <th>Margin Δ</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {ledger.slice(0, 60).map((e) => {
                  const w = Number(e.walletDelta);
                  const a = Number(e.availableDelta);
                  const m = Number(e.marginDelta);
                  return (
                    <tr key={e.id}>
                      <td>{fmtTime(e.timestamp)}</td>
                      <td style={{ fontFamily: 'var(--font-ui)', textTransform: 'uppercase', fontSize: 10 }}>
                        {e.type.replace('_', ' ')}
                      </td>
                      <td className={w > 0 ? 'up' : w < 0 ? 'down' : ''}>{fmtSigned(e.walletDelta)}</td>
                      <td className={a > 0 ? 'up' : a < 0 ? 'down' : ''}>{fmtSigned(e.availableDelta)}</td>
                      <td className={m > 0 ? 'up' : m < 0 ? 'down' : ''}>{fmtSigned(e.marginDelta)}</td>
                      <td style={{ fontFamily: 'var(--font-ui)', color: 'var(--text-secondary)' }}>{e.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === 'engine' && <EnginePreviewPanel instrument={instrument} markPrice={markPrice} />}
    </div>
  );
}
