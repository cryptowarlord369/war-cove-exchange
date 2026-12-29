import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { InstrumentConfig } from '../config/instruments';
import {
  TIMEFRAMES,
  formatCandleCountdown,
  getCandleCloseMs,
  type OhlcCandle,
  type Timeframe,
} from '../engine/heikinAshi';
import { formatDateUtc, formatPrice } from '../utils/format';
import type { ChartPriceLineSpec } from '../utils/positionLines';

interface ChartPanelProps {
  instrument: InstrumentConfig;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  candles: OhlcCandle[];
  liveCandle: OhlcCandle | null;
  gapStartSec?: number | null;
  positionLines?: readonly ChartPriceLineSpec[];
  loading: boolean;
  error: string | null;
  /** Incremented whenever a fresh symbol/timeframe dataset finishes loading */
  datasetVersion: number;
}

function formatUtcHm(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function toChartBar(c: OhlcCandle): CandlestickData<UTCTimestamp> {
  return {
    time: c.time as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  };
}

export function ChartPanel({
  instrument,
  timeframe,
  onTimeframeChange,
  candles,
  liveCandle,
  gapStartSec = null,
  positionLines = [],
  loading,
  error,
  datasetVersion,
}: ChartPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const [hovered, setHovered] = useState<OhlcCandle | null>(null);
  const [countdown, setCountdown] = useState<string>(() =>
    formatCandleCountdown(getCandleCloseMs(Date.now(), timeframe) - Date.now())
  );
  const [axisPos, setAxisPos] = useState<{ top: number; width: number } | null>(null);
  const liveCloseRef = useRef<number | null>(null);

  const resetChartView = () => {
    const chart = chartRef.current;
    if (!chart || candles.length === 0) return;
    chart.priceScale('right').applyOptions({ autoScale: true });
    if (timeframe === '1M' || timeframe === '1w' || candles.length <= 120) {
      chart.timeScale().fitContent();
    } else {
      chart.timeScale().setVisibleLogicalRange({
        from: candles.length - 120,
        to: candles.length + 6,
      });
    }
  };

  const syncCountdownPosition = () => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const el = containerRef.current;
    const closePrice = liveCloseRef.current;
    if (!chart || !series || !el || closePrice === null) {
      setAxisPos(null);
      return;
    }
    const y = series.priceToCoordinate(closePrice);
    if (y === null || !Number.isFinite(y)) {
      setAxisPos(null);
      return;
    }
    const psWidth = chart.priceScale('right').width();
    const maxTop = Math.max(4, el.clientHeight - 48);
    // Position directly beneath the live price label on the right-hand price axis
    const top = Math.min(maxTop, Math.max(4, y + 9));
    setAxisPos({ top, width: Math.max(88, psWidth) });
  };

  // Initialize lightweight-charts instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#111114' },
        textColor: '#9c9ca8',
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(37, 37, 45, 0.55)' },
        horzLines: { color: 'rgba(37, 37, 45, 0.55)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(212, 175, 55, 0.55)', labelBackgroundColor: '#25252d' },
        horzLine: { color: 'rgba(212, 175, 55, 0.55)', labelBackgroundColor: '#25252d' },
      },
      rightPriceScale: {
        borderColor: '#25252d',
        scaleMargins: { top: 0.1, bottom: 0.12 },
        minimumWidth: 88,
      },
      timeScale: {
        borderColor: '#25252d',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#0ecb81',
      downColor: '#f6465d',
      borderUpColor: '#0ecb81',
      borderDownColor: '#f6465d',
      wickUpColor: '#0ecb81',
      wickDownColor: '#f6465d',
      priceFormat: {
        type: 'price',
        precision: instrument.pricePrecision,
        minMove: 1 / 10 ** instrument.pricePrecision,
      },
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData.size) {
        setHovered(null);
        return;
      }
      const data = param.seriesData.get(series) as CandlestickData<UTCTimestamp> | undefined;
      if (data) {
        setHovered({
          time: Number(data.time),
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
        });
      }
    });

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          syncCountdownPosition();
        }
      }
    });
    observer.observe(el);

    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      syncCountdownPosition();
    });

    chartRef.current = chart;
    seriesRef.current = series;

    return () => {
      observer.disconnect();
      priceLinesRef.current = [];
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update price precision whenever active instrument changes
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    series.applyOptions({
      priceFormat: {
        type: 'price',
        precision: instrument.pricePrecision,
        minMove: 1 / 10 ** instrument.pricePrecision,
      },
    });
  }, [instrument.pricePrecision]);

  // Load full dataset when symbol/timeframe refreshes
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    if (candles.length === 0) {
      series.setData([]);
      return;
    }

    series.setData(candles.map(toChartBar));

    // For Month/Week show all available history immediately; for shorter TFs frame the latest 120 bars
    if (timeframe === '1M' || timeframe === '1w' || candles.length <= 120) {
      chart.timeScale().fitContent();
    } else {
      chart.timeScale().setVisibleLogicalRange({
        from: candles.length - 120,
        to: candles.length + 5,
      });
    }
    liveCloseRef.current = candles[candles.length - 1].close;
    window.requestAnimationFrame(syncCountdownPosition);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetVersion]);

  // Apply live developing Heikin Ashi candle tick smoothly
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || !liveCandle) return;
    try {
      series.update(toChartBar(liveCandle));
      liveCloseRef.current = liveCandle.close;
      syncCountdownPosition();
    } catch {
      // Ignore rare out-of-order frame during rapid TF switch
    }
  }, [liveCandle]);

  // Sync horizontal entry & liquidation price lines for active book on selected symbol
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;

    // Clear all previous lines to guarantee zero stale lines or duplicates across switches/Auto
    for (const prevLine of priceLinesRef.current) {
      try {
        series.removePriceLine(prevLine);
      } catch {
        // ignore if already removed
      }
    }
    priceLinesRef.current = [];

    for (const spec of positionLines) {
      const created = series.createPriceLine({
        price: spec.price,
        color: spec.color,
        lineWidth: 1,
        lineStyle:
          spec.lineStyle === 'dotted'
            ? LineStyle.Dotted
            : spec.lineStyle === 'dashed'
              ? LineStyle.Dashed
              : LineStyle.Solid,
        axisLabelVisible: true,
        title: spec.title,
      });
      priceLinesRef.current.push(created);
    }
  }, [positionLines, datasetVersion]);

  // Live 1-second candle close countdown keyed strictly to selected timeframe
  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      const closeMs = getCandleCloseMs(now, timeframe);
      setCountdown(formatCandleCountdown(closeMs - now));
      syncCountdownPosition();
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [timeframe]);

  const displayed = hovered ?? liveCandle ?? candles[candles.length - 1] ?? null;
  const isUp = displayed ? displayed.close >= displayed.open : true;
  const firstDate = candles.length > 0 ? formatDateUtc(candles[0].time) : null;

  return (
    <div className="panel chart-panel">
      <div className="chart-toolbar">
        <div className="tf-group" role="tablist" aria-label="Timeframes">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.id}
              type="button"
              role="tab"
              aria-selected={tf.id === timeframe}
              className={`tf-btn ${tf.id === timeframe ? 'active' : ''}`}
              onClick={() => onTimeframeChange(tf.id)}
            >
              {tf.label}
            </button>
          ))}
        </div>

        <div className="chart-meta">
          <span className="ha-badge">Heikin Ashi</span>
          {gapStartSec !== null && (
            <span className="gap-badge" role="status">
              History gap — live candles from {formatUtcHm(gapStartSec)} UTC
            </span>
          )}
          {candles.length > 0 && (
            <span className="num">
              {candles.length} bars{firstDate ? ` · from ${firstDate}` : ''}
            </span>
          )}
          <button
            type="button"
            className="tf-btn auto-btn"
            onClick={resetChartView}
            title="Reset zoom and pan to default view with live candle visible"
          >
            Auto
          </button>
        </div>
      </div>

      <div className="chart-legend num">
        <div className="chart-legend-left">
          <span style={{ color: '#f2f2f5', fontWeight: 700, fontFamily: 'var(--font-ui)' }}>
            {instrument.symbol} · {TIMEFRAMES.find((t) => t.id === timeframe)?.label} (HA)
          </span>
          {displayed && (
            <>
              <span className="legend-item">
                <span>O</span>
                <strong className={isUp ? 'up' : 'down'}>
                  {formatPrice(displayed.open, instrument.pricePrecision)}
                </strong>
              </span>
              <span className="legend-item">
                <span>H</span>
                <strong className={isUp ? 'up' : 'down'}>
                  {formatPrice(displayed.high, instrument.pricePrecision)}
                </strong>
              </span>
              <span className="legend-item">
                <span>L</span>
                <strong className={isUp ? 'up' : 'down'}>
                  {formatPrice(displayed.low, instrument.pricePrecision)}
                </strong>
              </span>
              <span className="legend-item">
                <span>C</span>
                <strong className={isUp ? 'up' : 'down'}>
                  {formatPrice(displayed.close, instrument.pricePrecision)}
                </strong>
              </span>
            </>
          )}
        </div>
        <span className="chart-hint-inline" style={{ fontFamily: 'var(--font-ui)' }}>
          Scroll to zoom · Drag to pan · Pinch on touch
        </span>
      </div>

      <div className="chart-body" ref={containerRef}>
        {axisPos && candles.length > 0 && !loading && (
          <div
            className={`candle-countdown-tag num ${((liveCandle ?? candles[candles.length - 1]).close >= (liveCandle ?? candles[candles.length - 1]).open) ? 'up' : 'down'}`}
            style={{ top: axisPos.top, width: axisPos.width }}
            aria-label="Candle close countdown"
          >
            {countdown}
          </div>
        )}
        {loading && <div className="chart-overlay-msg">Loading Bitunix {timeframe} history…</div>}
        {!loading && error && (
          <div className="chart-overlay-msg" style={{ color: '#f6465d' }}>
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
