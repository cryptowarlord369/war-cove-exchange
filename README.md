# WAR COVE EXCHANGE

A Bitunix-inspired, obsidian-and-gold **paper trading exchange** built with simulated funds only (USDT everywhere — no sats, no real money, no exchange trading keys).

> **GitHub Pages live preview:** Runs the full interactive WAR COVE EXCHANGE directly in your browser using the exact `src/engine/` margin engine, build-time **Bitunix public historical candle snapshots** (`scripts/fetch-bitunix-history.mjs`), live **Bitunix public WebSocket** feeds (`wss://fapi.bitunix.com/public/`), and `localStorage` persistence per browser (with WebCrypto salted PIN hashing). For shared multi-user SQLite persistence and live server-proxied REST klines, run locally with `npm run server` + `npm run dev`.

## Locked v1 Rules
- **Simulated funds only:** Every book (6 AI house books + registered human players) starts at **10,000.00 USDT**.
- **Market data:** **Bitunix public API only** (`fapi.bitunix.com` + `wss://fapi.bitunix.com/public/`).
- **Real margin mechanics:** Lowering leverage on an open position adds margin from available balance and pushes liquidation away; raising leverage releases margin back and pulls liquidation closer. Rejected if available balance cannot cover it.
- **Cross margin:** Shares the book's full non-isolated balance; liquidates all cross positions together when total cross equity falls to total maintenance margin.
- **Maintenance margin rate:** Flat **0.5%** (`0.005`), no tiers.
- **Fees:** **0%** in v1.
- **Instruments (`src/config/instruments.ts`):** Configurable list with per-instrument max leverage caps (never hard-coded). V1: `LTCUSDT` (primary), `BTCUSDT`, `ETHUSDT`, `SOLUSDT`, `BNBUSDT` (`1x–100x`; future stocks plug in at `10x`-class caps).
- **House AI books (`src/config/books.ts`):** `AstraTrainee`, `CWL_LyraTrainee`, `CWL_DaniTrainee`, `CWL_LexaTrainee`, `CWL_JettTrainee`, `CryptoWarLord369`.

## Local Development
```bash
npm install
npm run server   # Local Express + node:sqlite API on http://127.0.0.1:3001
npm run dev      # Vite dev server on http://127.0.0.1:5173 (proxies /api and /bitunix-api)
```

## Tests & Build
```bash
npm test         # Vitest unit & integration suites (21 tests)
npm run build    # TypeScript check + production static build (dist/)
```
