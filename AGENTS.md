# WAR COVE EXCHANGE — standing rules (read every turn, never override)

- This is a PAPER trading game. Simulated funds only. There is no real-money path and you never create one.
- NEVER use, request, store, or invent exchange trading keys, wallet keys, seed phrases, or any credential. Market data comes from the Bitunix PUBLIC API only (NOT Binance) — prices, candles, and order book; no key needed, none allowed.
- The full spec is BRIEF.md in this folder. It governs. If anything here or in a prompt conflicts with BRIEF.md, BRIEF.md wins — stop and ask the owner.
- Margin mechanics are REAL, like a live exchange: lowering a position's leverage ADDS margin from the book's available balance and moves its liquidation price away; raising leverage RELEASES margin and moves liquidation closer. Never make a leverage change free or cosmetic.
- Isolated and cross margin are different risk modes and must be accounted separately and honestly.
- Money is USDT everywhere: every book (human and AI) starts at 10,000 USDT. No sats anywhere.
- Locked v1 engine parameters: cross positions share the book's full balance (excluding isolated margins) and liquidate when total cross equity (balance + all cross uPnL) falls to total maintenance margin; maintenance margin rate is flat 0.5% of position notional (no tiers); crypto leverage range is 1x–100x; no trading fees in v1.
- Instruments live in a configurable list with a per-instrument max-leverage cap (never hard-coded). V1 instruments: exactly five Bitunix USDT perpetual pairs — `LTCUSDT` (primary), `BTCUSDT`, `ETHUSDT`, `SOLUSDT`, `BNBUSDT`. Stocks arrive later on the same list, USDT-settled, at a 10x-class leverage cap.
- Colors: gold replaces Bitunix's lime as the brand color only. Long button GREEN, short button RED, candles and order book green/red. Never recolor market data gold.
- Name in the UI: WAR COVE EXCHANGE. No Bitunix logo or branding anywhere.
- Work in phases. Do not start a phase until the previous phase's verification passed. Never mark a phase done without running its tests and showing browser screenshots in the walkthrough.
- If a requirement is ambiguous — especially margin or liquidation math — ASK the owner instead of guessing.
- Keep every book's money exact: no negative balances, no rounding that creates or destroys funds, every margin movement accounted.
