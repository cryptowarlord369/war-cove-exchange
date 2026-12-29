import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthModal } from './components/AuthModal';
import { BottomTables } from './components/BottomTables';
import { ChartPanel } from './components/ChartPanel';
import { Header } from './components/Header';
import { LeverageModal } from './components/LeverageModal';
import { MarginAdjustModal } from './components/MarginAdjustModal';
import { OrderBookPanel } from './components/OrderBookPanel';
import { OrderPanel } from './components/OrderPanel';
import { ScoreboardModal } from './components/ScoreboardModal';
import { TickerBar } from './components/TickerBar';
import { TpSlModal } from './components/TpSlModal';
import { ENABLED_INSTRUMENTS, PRIMARY_INSTRUMENT, getInstrument } from './config/instruments';
import { buildPositionPriceLines } from './utils/positionLines';
import { initSoundUnlock, isSoundEnabled, playTradeSound, setSoundEnabled } from './utils/sounds';
import { getBookSummary, getPositionViews } from './engine/engine';
import { toHeikinAshi, updateLiveHeikinAshi, type OhlcCandle, type Timeframe } from './engine/heikinAshi';
import type { BookState, MarginMode, MarkPriceMap, OrderType, PositionView, Side } from './engine/types';
import {
  adjustPositionLeverage,
  adjustPositionMarginApi,
  cancelOrder,
  clearPositionTpSlApi,
  closePositionApi,
  fetchBook,
  fetchSessionBook,
  listBooks,
  logoutPlayer,
  setPositionTpSlApi,
  submitLimitOrder,
  submitMarketOrder,
  syncMarkPrices,
  type BookListItem,
} from './services/api';
import {
  BitunixPublicStream,
  fetchDepth,
  fetchKlines,
  fetchTickers,
  type OrderBookSnapshot,
  type TickerSnapshot,
} from './services/bitunix';

const ALL_SYMBOLS = ENABLED_INSTRUMENTS.map((i) => i.symbol);

interface ToastMsg {
  id: number;
  kind: 'success' | 'error' | 'warn';
  text: string;
}

export default function App() {
  const [symbol, setSymbol] = useState<string>(PRIMARY_INSTRUMENT.symbol);
  const [timeframe, setTimeframe] = useState<Timeframe>('1M');
  const [feedStatus, setFeedStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'error'>('connecting');
  const [tickers, setTickers] = useState<Record<string, TickerSnapshot>>({});
  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);
  const [haCandles, setHaCandles] = useState<OhlcCandle[]>([]);
  const [liveCandle, setLiveCandle] = useState<OhlcCandle | null>(null);
  const [gapStartSec, setGapStartSec] = useState<number | null>(null);
  const [datasetVersion, setDatasetVersion] = useState(0);
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);

  // Trading state (server-authoritative SQLite backend)
  const [books, setBooks] = useState<BookListItem[]>([]);
  const [activeBookId, setActiveBookId] = useState<string>('');
  const [activeBook, setActiveBook] = useState<BookState | null>(null);
  const [signedInBook, setSignedInBook] = useState<BookState | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [pickedLimitPrice, setPickedLimitPrice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [levModalPosId, setLevModalPosId] = useState<string | null>(null);
  const [marginModalPosId, setMarginModalPosId] = useState<string | null>(null);
  const [tpSlModalPosId, setTpSlModalPosId] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => isSoundEnabled());
  const [toast, setToast] = useState<ToastMsg | null>(null);

  useEffect(() => {
    initSoundUnlock();
  }, []);

  const handleToggleSound = useCallback(() => {
    setSoundEnabledState((prev) => {
      const next = !prev;
      setSoundEnabled(next);
      return next;
    });
  }, []);

  const streamRef = useRef<BitunixPublicStream | null>(null);
  const haHistoryRef = useRef<OhlcCandle[]>([]);
  const symbolRef = useRef(symbol);
  const tfRef = useRef(timeframe);
  const tickersRef = useRef(tickers);
  const activeBookRef = useRef(activeBook);
  symbolRef.current = symbol;
  tfRef.current = timeframe;
  tickersRef.current = tickers;
  activeBookRef.current = activeBook;

  const activeInstrument = getInstrument(symbol) ?? PRIMARY_INSTRUMENT;

  const notify = useCallback((kind: ToastMsg['kind'], text: string) => {
    const id = Date.now();
    setToast({ id, kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 4500);
  }, []);

  const refreshBooksList = useCallback(async () => {
    const list = await listBooks();
    setBooks(list);
    return list;
  }, []);

  // Load books list & restore saved human player session on mount
  useEffect(() => {
    let cancelled = false;
    Promise.all([refreshBooksList(), fetchSessionBook()])
      .then(([list, sessionBook]) => {
        if (cancelled) return;
        if (sessionBook) {
          setSignedInBook(sessionBook);
          setActiveBookId(sessionBook.id);
          setActiveBook(sessionBook);
          return;
        }
        if (list.length > 0) {
          const saved = window.localStorage.getItem('wc_active_book');
          const pick =
            list.find((b) => b.id === saved && b.kind === 'ai') ??
            list.find((b) => b.displayName === 'CryptoWarLord369') ??
            list[0];
          setActiveBookId(pick.id);
        }
      })
      .catch(() => {
        if (!cancelled) notify('error', 'Local trading API offline — start server with npm run server.');
      });
    return () => {
      cancelled = true;
    };
  }, [notify, refreshBooksList]);

  // Load full BookState whenever activeBookId changes
  useEffect(() => {
    if (!activeBookId) return;
    window.localStorage.setItem('wc_active_book', activeBookId);
    let cancelled = false;
    fetchBook(activeBookId)
      .then((b) => {
        if (!cancelled) setActiveBook(b);
      })
      .catch((err) => {
        if (!cancelled) notify('error', err instanceof Error ? err.message : 'Failed to load book.');
      });
    return () => {
      cancelled = true;
    };
  }, [activeBookId, notify]);

  // Initial REST ticker snapshot for all 5 configured instruments
  useEffect(() => {
    let cancelled = false;
    fetchTickers(ALL_SYMBOLS)
      .then((rows) => {
        if (cancelled) return;
        setTickers((prev) => {
          const next = { ...prev };
          for (const r of rows) next[r.symbol] = r;
          return next;
        });
      })
      .catch(() => {
        // WS stream will populate tickers
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Managed Bitunix public WebSocket stream
  useEffect(() => {
    const stream = new BitunixPublicStream(ALL_SYMBOLS, symbolRef.current, tfRef.current, {
      onStatus: setFeedStatus,
      onTicker: (sym, patch) => {
        setTickers((prev) => {
          const existing = prev[sym];
          const merged: TickerSnapshot = {
            symbol: sym,
            markPrice: patch.markPrice ?? existing?.markPrice ?? patch.lastPrice ?? 0,
            lastPrice: patch.lastPrice ?? existing?.lastPrice ?? patch.markPrice ?? 0,
            open24h: patch.open24h ?? existing?.open24h ?? 0,
            high24h: patch.high24h ?? existing?.high24h ?? 0,
            low24h: patch.low24h ?? existing?.low24h ?? 0,
            baseVol24h: patch.baseVol24h ?? existing?.baseVol24h ?? 0,
            quoteVol24h: patch.quoteVol24h ?? existing?.quoteVol24h ?? 0,
            changePct24h: patch.changePct24h ?? existing?.changePct24h ?? 0,
            indexPrice: patch.indexPrice ?? existing?.indexPrice,
            fundingRatePct: patch.fundingRatePct ?? existing?.fundingRatePct,
          };
          return { ...prev, [sym]: merged };
        });
      },
      onDepth: (book) => {
        if (book.symbol === symbolRef.current) {
          setOrderBook(book);
        }
      },
      onKline: (sym, tf, raw) => {
        if (sym !== symbolRef.current || tf !== tfRef.current) return;
        if (haHistoryRef.current.length === 0) return;
        const { candle, gapStartedAtSec, nextHistory } = updateLiveHeikinAshi(
          haHistoryRef.current,
          raw,
          tf
        );
        haHistoryRef.current = nextHistory;
        if (gapStartedAtSec !== null) {
          setGapStartSec((prev) => prev ?? gapStartedAtSec);
        }
        setLiveCandle(candle);
      },
    });
    streamRef.current = stream;
    stream.start();
    return () => {
      stream.dispose();
      streamRef.current = null;
    };
  }, []);

  // Load REST depth snapshot when symbol changes
  useEffect(() => {
    let cancelled = false;
    setOrderBook(null);
    fetchDepth(symbol, 15)
      .then((book) => {
        if (!cancelled && book) setOrderBook(book);
      })
      .catch(() => {
        // WS depth_book15 will populate live book
      });
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  // Load deep historical klines + switch WS subscription on symbol/timeframe change
  useEffect(() => {
    let cancelled = false;
    setChartLoading(true);
    setChartError(null);
    setLiveCandle(null);
    setGapStartSec(null);
    haHistoryRef.current = [];
    streamRef.current?.switchSubscription(symbol, timeframe);

    fetchKlines(symbol, timeframe)
      .then((raw) => {
        if (cancelled) return;
        const ha = toHeikinAshi(raw);
        haHistoryRef.current = ha;
        setHaCandles(ha);
        setDatasetVersion((v) => v + 1);
        setChartLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setChartError(err instanceof Error ? err.message : 'Failed to load Bitunix candles');
        setChartLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [symbol, timeframe]);

  // Real-time Bitunix mark price sync loop for resting limit fills & liquidations
  useEffect(() => {
    const timer = window.setInterval(() => {
      const book = activeBookRef.current;
      if (!book) return;
      if (book.positions.length === 0 && book.openOrders.length === 0) return;

      const marks: MarkPriceMap = {};
      for (const [sym, t] of Object.entries(tickersRef.current)) {
        if (t.markPrice > 0) marks[sym] = t.markPrice;
      }
      if (Object.keys(marks).length === 0) return;

      syncMarkPrices(book.id, marks)
        .then((res) => {
          if (!res.changed) return;
          // Ignore stale response if user switched books mid-flight
          if (activeBookRef.current?.id !== book.id) return;
          setActiveBook(res.book);
          if (res.filledOrderIds.length > 0) {
            playTradeSound('open');
            notify('success', `Filled ${res.filledOrderIds.length} limit order(s) at live market price.`);
          }
          if (res.liquidatedIsolatedIds.length > 0 || res.liquidatedCrossIds.length > 0) {
            playTradeSound('liquidation');
          }
          if (res.liquidatedIsolatedIds.length > 0) {
            notify('warn', `Isolated liquidation triggered (${res.liquidatedIsolatedIds.length} position).`);
          }
          if (res.liquidatedCrossIds.length > 0) {
            notify('warn', `Cross liquidation triggered (${res.liquidatedCrossIds.length} position(s)).`);
          }
          if (res.triggeredTpSl && res.triggeredTpSl.length > 0) {
            for (const ev of res.triggeredTpSl) {
              const pnl = Number(ev.realizedPnL);
              playTradeSound(pnl >= 0 ? 'close_profit' : 'close_loss');
              notify(
                pnl >= 0 ? 'success' : 'warn',
                `${ev.kind.toUpperCase()} triggered on ${ev.symbol} (${Number(ev.closedQty).toFixed(3)}) — ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} USDT`
              );
            }
          }
        })
        .catch(() => {
          // transient poll errors ignored
        });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [notify]);

  const markMap: MarkPriceMap = useMemo(() => {
    const map: MarkPriceMap = {};
    for (const [sym, t] of Object.entries(tickers)) {
      if (t.markPrice > 0) map[sym] = t.markPrice;
    }
    return map;
  }, [tickers]);

  const bookSummary = useMemo(
    () => (activeBook ? getBookSummary(activeBook, markMap) : null),
    [activeBook, markMap]
  );

  const positionViews = useMemo(
    () => (activeBook ? getPositionViews(activeBook, markMap) : []),
    [activeBook, markMap]
  );

  const chartPositionLines = useMemo(
    () => buildPositionPriceLines(positionViews, activeInstrument.symbol, activeInstrument.qtyPrecision),
    [positionViews, activeInstrument.symbol, activeInstrument.qtyPrecision]
  );

  const levModalPos: PositionView | null = useMemo(
    () => (levModalPosId ? positionViews.find((p) => p.id === levModalPosId) ?? null : null),
    [levModalPosId, positionViews]
  );

  const marginModalPos: PositionView | null = useMemo(
    () => (marginModalPosId ? positionViews.find((p) => p.id === marginModalPosId) ?? null : null),
    [marginModalPosId, positionViews]
  );

  const tpSlModalPos: PositionView | null = useMemo(
    () => (tpSlModalPosId ? positionViews.find((p) => p.id === tpSlModalPosId) ?? null : null),
    [tpSlModalPosId, positionViews]
  );

  const openPositionsForSymbol = useMemo(
    () =>
      (activeBook?.positions ?? [])
        .filter((p) => p.symbol === activeInstrument.symbol)
        .map((p) => ({ side: p.side, mode: p.mode })),
    [activeBook, activeInstrument.symbol]
  );

  const activeTicker = tickers[activeInstrument.symbol];

  async function handleSubmitOrder(order: {
    orderType: OrderType;
    side: Side;
    mode: MarginMode;
    qty: string;
    price: string;
    leverage: number;
  }) {
    if (!activeBook) {
      notify('error', 'No active book loaded.');
      return;
    }
    setSubmitting(true);
    try {
      if (order.orderType === 'market') {
        const res = await submitMarketOrder(activeBook.id, {
          symbol: activeInstrument.symbol,
          side: order.side,
          mode: order.mode,
          qty: order.qty,
          price: order.price,
          leverage: order.leverage,
        });
        setActiveBook(res.book);
        playTradeSound('open');
        notify(
          'success',
          `Opened ${order.side.toUpperCase()} ${order.qty} ${activeInstrument.baseAsset} @ ${Number(order.price).toFixed(activeInstrument.pricePrecision)} (${order.leverage}x ${order.mode})`
        );
      } else {
        const res = await submitLimitOrder(activeBook.id, {
          symbol: activeInstrument.symbol,
          side: order.side,
          mode: order.mode,
          qty: order.qty,
          price: order.price,
          leverage: order.leverage,
        });
        setActiveBook(res.book);
        notify(
          'success',
          `Placed Limit ${order.side.toUpperCase()} ${order.qty} ${activeInstrument.baseAsset} @ ${Number(order.price).toFixed(activeInstrument.pricePrecision)} (reserved ${Number(res.order.reservedMargin).toFixed(2)} USDT)`
        );
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Order rejected.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmLeverage(newLeverage: number) {
    if (!activeBook || !levModalPos) return;
    setSubmitting(true);
    try {
      const mark = markMap[levModalPos.symbol] ?? levModalPos.markPrice;
      const res = await adjustPositionLeverage(activeBook.id, levModalPos.id, {
        newLeverage,
        markPrice: String(mark),
        markPrices: markMap,
      });
      setActiveBook(res.book);
      const d = Number(res.adjustment.marginDelta);
      notify(
        'success',
        d > 0
          ? `Leverage lowered to ${newLeverage}x — added ${d.toFixed(2)} USDT from available balance.`
          : `Leverage raised to ${newLeverage}x — released ${Math.abs(d).toFixed(2)} USDT back to available balance.`
      );
      setLevModalPosId(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Leverage change rejected.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmMarginAdjust(deltaUsdt: string) {
    if (!activeBook || !marginModalPos) return;
    setSubmitting(true);
    try {
      const mark = markMap[marginModalPos.symbol] ?? marginModalPos.markPrice;
      const res = await adjustPositionMarginApi(activeBook.id, marginModalPos.id, {
        delta: deltaUsdt,
        markPrice: String(mark),
      });
      setActiveBook(res.book);
      const d = Number(res.adjustment.marginDelta);
      notify(
        'success',
        d > 0
          ? `Added ${d.toFixed(2)} USDT margin to isolated position (qty & entry unchanged).`
          : `Reduced ${Math.abs(d).toFixed(2)} USDT margin back to available balance.`
      );
      setMarginModalPosId(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Margin adjustment rejected.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePartialClose(pos: PositionView, pct: number) {
    if (!activeBook) return;
    const closePrice = String(markMap[pos.symbol] ?? pos.markPrice);
    try {
      const res = await closePositionApi(activeBook.id, pos.id, { closePrice, pct });
      setActiveBook(res.book);
      const pnl = Number(res.closed.realizedPnL);
      playTradeSound(pnl >= 0 ? 'close_profit' : 'close_loss');
      notify(
        pnl >= 0 ? 'success' : 'warn',
        `Closed ${res.closed.isFull ? '100%' : `${pct}%`} (${Number(res.closed.closedQty).toFixed(3)} ${pos.symbol}) @ ${Number(closePrice).toFixed(2)} (Realized ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} USDT)`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Partial close failed.');
    }
  }

  async function handleClosePosition(pos: PositionView) {
    if (!activeBook) return;
    const closePrice = String(markMap[pos.symbol] ?? pos.markPrice);
    try {
      const res = await closePositionApi(activeBook.id, pos.id, { closePrice });
      setActiveBook(res.book);
      const pnl = Number(res.closed.realizedPnL);
      playTradeSound(pnl >= 0 ? 'close_profit' : 'close_loss');
      notify(
        pnl >= 0 ? 'success' : 'warn',
        `Closed ${Number(res.closed.closedQty).toFixed(3)} ${pos.symbol} @ ${Number(closePrice).toFixed(2)} (Realized ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} USDT)`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Close failed.');
    }
  }

  async function handleSaveTpSl(payload: {
    takeProfitPrice?: string;
    stopLossPrice?: string;
    closePct: number;
  }): Promise<string | null> {
    if (!activeBook || !tpSlModalPos) return 'No active position.';
    setSubmitting(true);
    try {
      const mark = markMap[tpSlModalPos.symbol] ?? tpSlModalPos.markPrice;
      const res = await setPositionTpSlApi(activeBook.id, tpSlModalPos.id, {
        ...payload,
        markPrice: String(mark),
        markPrices: markMap,
      });
      setActiveBook(res.book);
      setTpSlModalPosId(null);
      notify('success', `TP/SL saved (${payload.closePct}%) on ${tpSlModalPos.symbol}.`);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'TP/SL rejected.';
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelTpSl() {
    if (!activeBook || !tpSlModalPos) return;
    setSubmitting(true);
    try {
      const res = await clearPositionTpSlApi(activeBook.id, tpSlModalPos.id);
      setActiveBook(res.book);
      setTpSlModalPosId(null);
      notify('success', `TP/SL cancelled on ${tpSlModalPos.symbol}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to cancel TP/SL.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelOrder(orderId: string) {
    if (!activeBook) return;
    try {
      const res = await cancelOrder(activeBook.id, orderId);
      setActiveBook(res.book);
      notify(
        'success',
        `Cancelled limit order — released ${Number(res.cancelledOrder.reservedMargin).toFixed(2)} USDT.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Cancel failed.');
    }
  }

  async function handleAuthenticated(book: BookState, isNew: boolean) {
    setSignedInBook(book);
    setActiveBookId(book.id);
    setActiveBook(book);
    setShowAuthModal(false);
    await refreshBooksList().catch(() => {});
    notify(
      'success',
      isNew
        ? `Welcome, ${book.displayName}! Your book starts at 10,000.00 USDT.`
        : `Signed in as ${book.displayName}.`
    );
  }

  async function handleLogout() {
    await logoutPlayer();
    setSignedInBook(null);
    const aiPick = books.find((b) => b.displayName === 'CryptoWarLord369') ?? books.find((b) => b.kind === 'ai');
    if (aiPick) setActiveBookId(aiPick.id);
    notify('success', 'Signed out of player profile.');
  }

  function handleSelectBook(nextId: string) {
    const target = books.find((b) => b.id === nextId);
    if (target && target.kind === 'human' && signedInBook?.id !== target.id) {
      setShowAuthModal(true);
      notify('warn', `Sign in with "${target.displayName}"'s PIN to trade on that player book.`);
      return;
    }
    setActiveBookId(nextId);
  }

  return (
    <div className="app-shell">
      <Header
        feedStatus={feedStatus}
        activeNav={showScoreboard ? 'scoreboard' : 'trade'}
        onOpenScoreboard={() => setShowScoreboard(true)}
        onOpenAuth={() => setShowAuthModal(true)}
        onLogout={handleLogout}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        signedInName={signedInBook?.displayName ?? null}
        books={books}
        activeBookId={activeBookId}
        onSelectBook={handleSelectBook}
        availableUsdt={bookSummary?.availableBalance}
        equityUsdt={bookSummary?.totalEquity}
      />
      <TickerBar activeInstrument={activeInstrument} tickers={tickers} onSelectSymbol={setSymbol} />

      {toast && (
        <div className={`toast-banner ${toast.kind}`} role="status">
          {toast.text}
        </div>
      )}

      <main className="exchange-grid">
        <div className="main-left-col">
          <ChartPanel
            instrument={activeInstrument}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            candles={haCandles}
            liveCandle={liveCandle}
            gapStartSec={gapStartSec}
            positionLines={chartPositionLines}
            loading={chartLoading}
            error={chartError}
            datasetVersion={datasetVersion}
          />
          <BottomTables
            instrument={activeInstrument}
            markPrice={activeTicker?.markPrice}
            book={activeBook}
            positionViews={positionViews}
            onAdjustLeverageClick={(pos) => setLevModalPosId(pos.id)}
            onAdjustMarginClick={(pos) => setMarginModalPosId(pos.id)}
            onTpSlClick={(pos) => setTpSlModalPosId(pos.id)}
            onPartialClose={handlePartialClose}
            onClosePosition={handleClosePosition}
            onCancelOrder={handleCancelOrder}
          />
        </div>

        <aside className="right-col">
          <OrderBookPanel
            instrument={activeInstrument}
            book={orderBook}
            lastPrice={activeTicker?.lastPrice}
            changePct24h={activeTicker?.changePct24h}
            onPickPrice={setPickedLimitPrice}
          />
          <OrderPanel
            instrument={activeInstrument}
            markPrice={activeTicker?.markPrice}
            lastPrice={activeTicker?.lastPrice}
            availableBalance={bookSummary?.availableBalance ?? '10000'}
            openPositionsForSymbol={openPositionsForSymbol}
            pickedLimitPrice={pickedLimitPrice}
            onClearedPickedPrice={() => setPickedLimitPrice(null)}
            submitting={submitting}
            onSubmitOrder={handleSubmitOrder}
          />
        </aside>
      </main>

      {levModalPos && (
        <LeverageModal
          position={levModalPos}
          instrument={getInstrument(levModalPos.symbol) ?? activeInstrument}
          availableBalance={bookSummary?.availableBalance ?? '0'}
          markPrice={String(markMap[levModalPos.symbol] ?? levModalPos.markPrice)}
          submitting={submitting}
          onClose={() => setLevModalPosId(null)}
          onConfirm={handleConfirmLeverage}
        />
      )}

      {marginModalPos && (
        <MarginAdjustModal
          position={marginModalPos}
          instrument={getInstrument(marginModalPos.symbol) ?? activeInstrument}
          availableBalance={bookSummary?.availableBalance ?? '0'}
          markPrice={String(markMap[marginModalPos.symbol] ?? marginModalPos.markPrice)}
          submitting={submitting}
          onClose={() => setMarginModalPosId(null)}
          onConfirm={handleConfirmMarginAdjust}
        />
      )}

      {tpSlModalPos && (
        <TpSlModal
          position={tpSlModalPos}
          instrument={getInstrument(tpSlModalPos.symbol) ?? activeInstrument}
          markPrice={String(markMap[tpSlModalPos.symbol] ?? tpSlModalPos.markPrice)}
          submitting={submitting}
          onClose={() => setTpSlModalPosId(null)}
          onSave={handleSaveTpSl}
          onCancelTpSl={handleCancelTpSl}
        />
      )}

      {showAuthModal && (
        <AuthModal
          onClose={() => setShowAuthModal(false)}
          onAuthenticated={handleAuthenticated}
        />
      )}

      {showScoreboard && (
        <ScoreboardModal
          markPrices={markMap}
          activeBookId={activeBookId}
          onClose={() => setShowScoreboard(false)}
        />
      )}
    </div>
  );
}
