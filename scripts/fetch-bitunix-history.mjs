/**
 * Fetches historical klines strictly from the Bitunix PUBLIC futures API at build time
 * so the static GitHub Pages site renders real deep Bitunix charts with zero CORS issues.
 * Live developing candles, tickers, mark prices, and order book depth continue streaming
 * directly from wss://fapi.bitunix.com/public/ in the browser.
 *
 * NO keys, NO credentials, NO Binance endpoints anywhere.
 */
import fs from 'node:fs';
import path from 'node:path';

const REST_BASE = 'https://fapi.bitunix.com/api/v1/futures/market/kline';
const SYMBOLS = ['LTCUSDT', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
const TIMEFRAMES = [
  { id: '1M', maxPages: 30 },
  { id: '1w', maxPages: 30 },
  { id: '1d', maxPages: 4 },
  { id: '6h', maxPages: 3 },
  { id: '1h', maxPages: 3 },
  { id: '3m', maxPages: 2 },
];

const OUT_DIR = path.resolve(process.cwd(), 'public', 'data', 'klines');
fs.mkdirSync(OUT_DIR, { recursive: true });

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchSymbolTf(symbol, tf, maxPages) {
  const byTime = new Map();
  let endTime = undefined;

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      symbol,
      interval: tf,
      limit: '200',
      type: 'LAST_PRICE',
    });
    if (endTime !== undefined) params.set('endTime', String(endTime));

    const res = await fetch(`${REST_BASE}?${params.toString()}`);
    if (!res.ok) throw new Error(`Bitunix HTTP ${res.status} for ${symbol} ${tf}`);
    const json = await res.json();
    if (json.code !== 0) throw new Error(`Bitunix API error ${json.code}: ${json.msg}`);

    const batch = json.data ?? [];
    if (batch.length === 0) break;

    let oldestMs = Infinity;
    let added = 0;
    for (const k of batch) {
      const ms = Number(k.time);
      if (ms < oldestMs) oldestMs = ms;
      const timeSec = Math.floor(ms / 1000);
      if (!byTime.has(timeSec)) {
        byTime.set(timeSec, {
          time: timeSec,
          open: Number(k.open),
          high: Number(k.high),
          low: Number(k.low),
          close: Number(k.close),
          volume: Number(k.baseVol),
        });
        added++;
      }
    }

    if (batch.length < 200 || !Number.isFinite(oldestMs) || added === 0) break;
    endTime = oldestMs - 1;
    await sleep(140); // respect Bitunix 10 req/s public rate limit
  }

  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

async function main() {
  let totalFiles = 0;
  for (const symbol of SYMBOLS) {
    for (const tf of TIMEFRAMES) {
      const candles = await fetchSymbolTf(symbol, tf.id, tf.maxPages);
      const outPath = path.join(OUT_DIR, `${symbol}_${tf.id}.json`);
      fs.writeFileSync(outPath, JSON.stringify(candles));
      totalFiles++;
      console.log(`Saved ${symbol}_${tf.id}.json (${candles.length} bars)`);
      await sleep(120);
    }
  }
  console.log(`Done: wrote ${totalFiles} Bitunix snapshot files to ${OUT_DIR}`);
}

main().catch((err) => {
  console.error('Failed to snapshot Bitunix history:', err);
  process.exit(1);
});
