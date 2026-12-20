import { useEffect, useRef, useState } from 'react';
import { BottomTables } from './components/BottomTables';
import { ChartPanel } from './components/ChartPanel';
import { Header } from './components/Header';
import { OrderBookPanel } from './components/OrderBookPanel';
import { OrderPanel } from './components/OrderPanel';
import { TickerBar } from './components/TickerBar';
import { ENABLED_INSTRUMENTS, PRIMARY_INSTRUMENT, getInstrument } from './config/instruments';
import { toHeikinAshi, updateLiveHeikinAshi, type OhlcCandle, type Timeframe } from './engine/heikinAshi';
import {
  BitunixPublicStream,
  fetchDepth,
  fetchKlines,
  fetchTickers,
  type OrderBookSnapshot,
  type TickerSnapshot,
} from './services/bitunix';

const ALL_SYMBOLS = ENABLED_INSTRUMENTS.map((i) => i.symbol);

export default function App() {
  const [symbol, setSymbol] = useState<string>(PRIMARY_INSTRUMENT.symbol);
  const [timeframe, setTimeframe] = useState<Timeframe>('1M');
  const [feedStatus, setFeedStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'error'>('connecting');
  const [tickers, setTickers] = useState<Record<string, TickerSnapshot>>({});
  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);
  const [haCandles, setHaCandles] = useState<OhlcCandle[]>([]);
  const [liveCandle, setLiveCandle] = useState<OhlcCandle | null>(null);
  const [datasetVersion, setDatasetVersion] = useState(0);
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);

  const streamRef = useRef<BitunixPublicStream | null>(null);
  const haHistoryRef = useRef<OhlcCandle[]>([]);
  const symbolRef = useRef(symbol);
  const tfRef = useRef(timeframe);
  symbolRef.current = symbol;
  tfRef.current = timeframe;

  const activeInstrument = getInstrument(symbol) ?? PRIMARY_INSTRUMENT;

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
        // WS stream will still populate tickers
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
        const { candle, nextHistory } = updateLiveHeikinAshi(haHistoryRef.current, raw);
        haHistoryRef.current = nextHistory;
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
        if (!cancelled) setOrderBook(book);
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

  const activeTicker = tickers[activeInstrument.symbol];

  return (
    <div className="app-shell">
      <Header feedStatus={feedStatus} activeNav="trade" onNavChange={() => {}} />
      <TickerBar activeInstrument={activeInstrument} tickers={tickers} onSelectSymbol={setSymbol} />

      <main className="exchange-grid">
        <div className="main-left-col">
          <ChartPanel
            instrument={activeInstrument}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            candles={haCandles}
            liveCandle={liveCandle}
            loading={chartLoading}
            error={chartError}
            datasetVersion={datasetVersion}
          />
          <BottomTables instrument={activeInstrument} markPrice={activeTicker?.markPrice} />
        </div>

        <aside className="right-col">
          <OrderBookPanel
            instrument={activeInstrument}
            book={orderBook}
            lastPrice={activeTicker?.lastPrice}
            changePct24h={activeTicker?.changePct24h}
          />
          <OrderPanel instrument={activeInstrument} markPrice={activeTicker?.markPrice} />
        </aside>
      </main>
    </div>
  );
}
