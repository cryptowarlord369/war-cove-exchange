# MOCK EXCHANGE — ANTIGRAVITY BUILD BRIEF
[Business - KICK] Ordered by CryptoWarLord369, 2026-12-19 (main chat). Built with Google Antigravity on his PC; Astra QCs via the shared repo. His words govern this spec.

## THE DECISION (locked 2026-12-19)
The lever is REAL margin mechanics. CryptoWarLord369, verbatim in substance: he does not want pulling the lever back to "help out" traders the way the current paper game does — if you pull the lever back, more money is added to the trade, the way it's supposed to work on a real exchange.

Consequences already on record (Astra flagged 2026-12-17, accepted by this order):
- The old [PAPER ONLY] Close Rule (push 50x+ in profit / pull 5x underwater before closing) does NOT apply to this build — it only worked because the old lever moved no money. Desk rules for this game get re-taught by CryptoWarLord369 before the desk migrates.
- The anti-liq guard's meaning changes: pulling a lever back to 10x now ADDS margin from the book's balance instead of being a free save. Guard design for this game is a separate, later decision.
- Isolated/cross + adding margin is the §18 kamikaze toolkit — in this build because he ordered real mechanics; how the desk may use it is his to teach, not assumed here.

## WHAT IT IS
An internal paper-trading game that LOOKS and BEHAVES like a real exchange — Bitunix-style interface, as close to Bitunix as possible short of its logo and branding, named the **WAR COVE EXCHANGE**. Simulated funds only. It is NOT a real exchange: no real money, no real order execution, no trading API keys anywhere in the project. Prices, candles, and order book data come from the Bitunix public API (NOT Binance).

## PLAYERS — HUMANS AND AGENTS ON ONE SCOREBOARD (added 2026-12-19)
Not just the house desk. People outside War Cove can play too — CryptoWarLord369 named his father-in-law as the first: a total beginner who knows nothing about leverage.
- Human players register a lightweight player profile: display name + password/PIN (stored hashed). NO email, NO personal information, no KYC anything — it is a paper game; the login exists for one reason only: so the game knows whose book is whose, saves his trades between visits, and ranks the right person on the scoreboard. Money is USDT everywhere — every book, human and AI, starts with the same simulated balance (10,000 USDT). No sats anywhere.
- The AI agent books and the human books live on ONE scoreboard: balance, realized P&L, open uPnL, position count — ranked together.
- Beginner surface: plain-language labels and short helper text on the leverage/margin controls (what leverage is, what isolated vs cross means, what liquidation means) so a first-timer is not staring at jargon. The trading itself stays honest — real mechanics, training-wheels words.
- Public play means a hosted deployment with real logins — that is a PHASE-2 step. Build the account/scoreboard structure for it now; do not deploy publicly in phase 1.

## LAYOUT (Bitunix-style, black-and-gold)
- Pair ticker bar across the top (pair, live price, 24h change, high/low).
- Big center chart.
- Right column: order book (red asks stacked over green bids) above the order panel.
- Bottom: positions table and open-orders table.
- Header carries the name WAR COVE EXCHANGE. No Bitunix branding or logos — layout and feel only.

## COLOR — GOLD REPLACES THE LIME (decided 2026-12-19, corrected same night by CryptoWarLord369)
Bitunix's lime green is its main brand color. Ours is GOLD: gold takes every place the lime appeared as brand/theme — highlights, active states, primary brand elements, the wordmark.
- Long button: GREEN. Short button: RED. Non-negotiable, exactly like a real exchange.
- Data colors stay honest: order-book bids green / asks red, Heikin Ashi candles green/red. Gold is the brand; green/red is the market talking. Never recolor data gold.

## CHART
- Heikin Ashi candles, the default and primary view, with the live developing candle.
- Mouse-wheel zoom, drag to pan, pinch-zoom on touch screens.
- Full timeframe ladder (small to big): 3M / 1H / 6H / Day / Week / Month.
- Live candle close countdown next to the live price label on the right-hand price axis (`MM:SS` under 1h, `HH:MM:SS` under 1d, `Xd HH:MM:SS` for Week/Month), plus an `Auto` button resetting zoom/pan to the default view with the live forming candle visible.
- Month candles need deep history — load all available history from the Bitunix public API.

## MARGIN & LEVERAGE — THE CORE OF THIS BUILD
- Every position is ISOLATED or CROSS, chosen at entry.
  - Isolated: only the margin assigned to that position is at risk for it.
  - Cross: all cross positions share the book's full balance (excluding margin walled off in isolated positions); liquidate when total cross equity (balance + all cross uPnL) falls to the total maintenance margin.
- Maintenance margin rate: flat 0.5% of position notional, no tiers.
- Leverage selectable at entry, capped per instrument (crypto range: 1x–100x; future stocks: 10x-class cap).
- Isolated positions support manual add/reduce margin (cannot reduce below maintenance margin; quantity & entry unchanged). Cross positions have no manual add-margin control because the shared balance backs them.
- Same-direction orders on an existing `(symbol, side, mode)` merge into that row (quantities add, size-weighted average entry, recalculated margin & liquidation). Opposite-direction Hedge Mode rows stay separate.
- Trading fees: none (0%) in v1.
- ADJUSTING LEVERAGE ON AN OPEN POSITION MOVES MARGIN, like a real exchange:
  - Lower the leverage → margin is ADDED from the book's available balance into the position; liquidation price moves AWAY.
  - Raise the leverage → margin is RELEASED back to the book's available balance; liquidation price moves CLOSER.
  - If the balance cannot cover an add, the adjustment is rejected — never negative balances, never free money.
- Liquidation price computed honestly from entry, leverage, assigned margin, and mode. A position whose mark price crosses its liquidation price liquidates: isolated loses its assigned margin; cross draws on the shared balance per cross rules.

## ORDERS & BOOKS
- Market and limit orders, long and short.
- Multiple player books: the current Arena's six AI books PLUS registered human books (see PLAYERS section), all on one scoreboard — per-player balances, positions, realized/unrealized P&L.
- Instruments: a configurable list with a per-instrument max-leverage cap, never hard-coded. V1 instruments are exactly five Bitunix USDT perpetual pairs: `LTCUSDT` (primary), `BTCUSDT`, `ETHUSDT`, `SOLUSDT`, `BNBUSDT` (1x–100x). Stocks arrive later on the same list, USDT-settled, at a 10x-class leverage cap.
- Full position view per book: entry, mark, leverage, margin mode, assigned margin, liquidation price, uPnL.

## DATA
- Bitunix public API only — NOT Binance (prices, candles, order book). No keys, no accounts, no execution endpoints.

## HARD LINES
- Simulated funds only, always. No real-money path exists in this build.
- No exchange trading keys, no wallet keys, nothing credential-bearing in the project folder.
- This is a NEW build in its own repo/folder. The current Arena engine and board are untouched and keep running.

## WORKFLOW
- Build in Antigravity with /plan first — CryptoWarLord369 reviews the plan before code.
- Project lives in a Git repo synced to GitHub so Astra can pull, read, and QC every piece before anything is called done.
- Desk migration (agents trading on this game) is a LATER step, only after CryptoWarLord369 re-teaches the close and kamikaze rules for real-mechanics play.
