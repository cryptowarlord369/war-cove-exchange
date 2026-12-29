import express from 'express';
import { ENGINE_PARAMS, INSTRUMENTS, getInstrument, type InstrumentConfig } from '../src/config/instruments';
import {
  adjustLeverage,
  adjustPositionMargin,
  cancelLimitOrder,
  clearPositionTpSl,
  closePosition,
  createBook,
  getBookSummary,
  openMarketOrder,
  partialClose,
  placeLimitOrder,
  processMarkPrices,
  setPositionTpSl,
} from '../src/engine/engine';
import type { BookState, MarginMode, MarkPriceMap, Side } from '../src/engine/types';
import { createSessionToken, extractBearerToken, hashPin, verifyPin } from './auth';
import type { ExchangeDb } from './db';

const INSTRUMENTS_BY_SYMBOL: Record<string, InstrumentConfig> = Object.fromEntries(
  INSTRUMENTS.map((i) => [i.symbol, i])
);

function parseSide(v: unknown): Side | null {
  return v === 'long' || v === 'short' ? v : null;
}

function parseMode(v: unknown): MarginMode | null {
  return v === 'isolated' || v === 'cross' ? v : null;
}

function slugBookId(name: string): string {
  const clean = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'player';
  return `human-${clean}-${Date.now().toString(36)}`;
}

function buildScoreboard(db: ExchangeDb, markPrices: MarkPriceMap) {
  const rows = db.listBooks().map((b) => {
    const s = getBookSummary(b, markPrices);
    return {
      id: b.id,
      displayName: b.displayName,
      kind: b.kind,
      walletBalance: s.walletBalance,
      realizedPnL: b.realizedPnL,
      openUPnL: s.totalUPnL,
      totalEquity: s.totalEquity,
      availableBalance: s.availableBalance,
      openPositionCount: s.openPositionCount,
      openOrderCount: s.openOrderCount,
    };
  });

  rows.sort((a, b) => Number(b.totalEquity) - Number(a.totalEquity));
  return rows.map((r, idx) => ({ rank: idx + 1, ...r }));
}

function requireHumanAuth(
  req: express.Request,
  res: express.Response,
  db: ExchangeDb,
  book: BookState
): boolean {
  if (book.kind !== 'human') return true;
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ ok: false, code: 'AUTH_REQUIRED', error: `Sign in as "${book.displayName}" to trade on this book.` });
    return false;
  }
  const sessionBookId = db.getBookIdBySession(token);
  if (!sessionBookId || sessionBookId !== book.id) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: `You do not have permission to modify "${book.displayName}".` });
    return false;
  }
  return true;
}

export function createApiApp(db: ExchangeDb): express.Express {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'war-cove-exchange-api' });
  });

  // ---- Auth (display name + salted PIN hash ONLY; no email/PII) ----
  app.post('/api/auth/register', (req, res) => {
    const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin : '';

    if (rawName.length < 2 || rawName.length > 24) {
      res.status(400).json({ ok: false, error: 'Display name must be 2–24 characters.' });
      return;
    }
    if (rawPin.length < 4 || rawPin.length > 32) {
      res.status(400).json({ ok: false, error: 'PIN / password must be 4–32 characters.' });
      return;
    }
    if (db.getBookRowByName(rawName)) {
      res.status(409).json({ ok: false, error: `Display name "${rawName}" is already taken.` });
      return;
    }

    const id = slugBookId(rawName);
    const book = createBook(id, rawName, 'human', ENGINE_PARAMS.startingBalanceUsdt);
    const pinHash = hashPin(rawPin);
    db.createHumanBook(book, pinHash);

    const token = createSessionToken();
    db.createSession(token, book.id);
    res.status(201).json({ ok: true, token, book });
  });

  app.post('/api/auth/login', (req, res) => {
    const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin : '';

    if (!rawName || !rawPin) {
      res.status(400).json({ ok: false, error: 'Enter both display name and PIN.' });
      return;
    }
    const row = db.getBookRowByName(rawName);
    if (!row || row.kind !== 'human' || !row.pin_hash) {
      res.status(401).json({ ok: false, error: 'Invalid display name or PIN.' });
      return;
    }
    if (!verifyPin(rawPin, row.pin_hash)) {
      res.status(401).json({ ok: false, error: 'Invalid display name or PIN.' });
      return;
    }

    const token = createSessionToken();
    db.createSession(token, row.id);
    const book = JSON.parse(row.state_json) as BookState;
    res.json({ ok: true, token, book });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    if (token) db.deleteSession(token);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ ok: false, error: 'Not signed in.' });
      return;
    }
    const bookId = db.getBookIdBySession(token);
    if (!bookId) {
      res.status(401).json({ ok: false, error: 'Session expired.' });
      return;
    }
    const book = db.getBook(bookId);
    if (!book) {
      res.status(401).json({ ok: false, error: 'Book not found.' });
      return;
    }
    res.json({ ok: true, book });
  });

  // ---- Unified Scoreboard (all 6 AI books + all registered human books) ----
  app.get('/api/scoreboard', (_req, res) => {
    res.json({ ok: true, entries: buildScoreboard(db, {}) });
  });

  app.post('/api/scoreboard', (req, res) => {
    const markPrices: MarkPriceMap =
      req.body?.markPrices && typeof req.body.markPrices === 'object' ? req.body.markPrices : {};
    res.json({ ok: true, entries: buildScoreboard(db, markPrices) });
  });

  // ---- Books & Trading ----
  app.get('/api/books', (_req, res) => {
    const books = db.listBooks().map((b) => ({
      id: b.id,
      displayName: b.displayName,
      kind: b.kind,
      startingBalance: b.startingBalance,
      realizedPnL: b.realizedPnL,
      liquidationDeficit: b.liquidationDeficit,
      summary: getBookSummary(b),
    }));
    res.json({ books });
  });

  app.get('/api/books/:id', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    res.json({ ok: true, book });
  });

  app.post('/api/books/:id/orders/market', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    if (!requireHumanAuth(req, res, db, book)) return;

    const { symbol, side, mode, qty, price, leverage } = req.body ?? {};
    const inst = typeof symbol === 'string' ? getInstrument(symbol) : undefined;
    const validSide = parseSide(side);
    const validMode = parseMode(mode);
    if (!inst || !validSide || !validMode) {
      res.status(400).json({ ok: false, code: 'INVALID_REQUEST', error: 'Invalid instrument, side, or margin mode.' });
      return;
    }

    const result = openMarketOrder(
      book,
      {
        symbol: inst.symbol,
        side: validSide,
        mode: validMode,
        qty,
        price,
        leverage: Number(leverage),
      },
      inst
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, code: result.code, error: result.error, book: result.book });
      return;
    }
    db.saveBook(result.book);
    res.json({ ok: true, book: result.book, position: result.value });
  });

  app.post('/api/books/:id/orders/limit', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    if (!requireHumanAuth(req, res, db, book)) return;

    const { symbol, side, mode, qty, price, leverage } = req.body ?? {};
    const inst = typeof symbol === 'string' ? getInstrument(symbol) : undefined;
    const validSide = parseSide(side);
    const validMode = parseMode(mode);
    if (!inst || !validSide || !validMode) {
      res.status(400).json({ ok: false, code: 'INVALID_REQUEST', error: 'Invalid instrument, side, or margin mode.' });
      return;
    }

    const result = placeLimitOrder(
      book,
      {
        symbol: inst.symbol,
        side: validSide,
        mode: validMode,
        qty,
        price,
        leverage: Number(leverage),
      },
      inst
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, code: result.code, error: result.error, book: result.book });
      return;
    }
    db.saveBook(result.book);
    res.json({ ok: true, book: result.book, order: result.value });
  });

  app.delete('/api/books/:id/orders/:orderId', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    if (!requireHumanAuth(req, res, db, book)) return;

    const result = cancelLimitOrder(book, req.params.orderId);
    if (!result.ok) {
      res.status(404).json({ ok: false, code: result.code, error: result.error, book: result.book });
      return;
    }
    db.saveBook(result.book);
    res.json({ ok: true, book: result.book, cancelledOrder: result.value });
  });

  app.post('/api/books/:id/positions/:positionId/leverage', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    if (!requireHumanAuth(req, res, db, book)) return;

    const pos = book.positions.find((p) => p.id === req.params.positionId);
    if (!pos) {
      res.status(404).json({ ok: false, code: 'POSITION_NOT_FOUND', error: 'Position not found.' });
      return;
    }
    const inst = getInstrument(pos.symbol);
    if (!inst) {
      res.status(400).json({ ok: false, code: 'INSTRUMENT_DISABLED', error: 'Instrument unavailable.' });
      return;
    }

    const { newLeverage, markPrice, markPrices } = req.body ?? {};
    const marks: MarkPriceMap = markPrices && typeof markPrices === 'object' ? markPrices : {};
    const effectiveMark = markPrice ?? marks[pos.symbol] ?? pos.entryPrice;

    const result = adjustLeverage(book, pos.id, Number(newLeverage), effectiveMark, inst, marks);
    if (!result.ok) {
      res.status(400).json({ ok: false, code: result.code, error: result.error, book: result.book });
      return;
    }
    db.saveBook(result.book);
    res.json({ ok: true, book: result.book, adjustment: result.value });
  });

  app.post('/api/books/:id/positions/:positionId/margin', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    if (!requireHumanAuth(req, res, db, book)) return;

    const pos = book.positions.find((p) => p.id === req.params.positionId);
    if (!pos) {
      res.status(404).json({ ok: false, code: 'POSITION_NOT_FOUND', error: 'Position not found.' });
      return;
    }

    const { delta, markPrice } = req.body ?? {};
    const effectiveMark = markPrice ?? pos.entryPrice;
    const result = adjustPositionMargin(book, pos.id, delta, effectiveMark);
    if (!result.ok) {
      res.status(400).json({ ok: false, code: result.code, error: result.error, book: result.book });
      return;
    }
    db.saveBook(result.book);
    res.json({ ok: true, book: result.book, adjustment: result.value });
  });

  app.post('/api/books/:id/positions/:positionId/tpsl', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    if (!requireHumanAuth(req, res, db, book)) return;

    const { takeProfitPrice, stopLossPrice, closePct, markPrice, markPrices } = req.body ?? {};
    const marks: MarkPriceMap = markPrices && typeof markPrices === 'object' ? markPrices : {};
    const pos = book.positions.find((p) => p.id === req.params.positionId);
    if (!pos) {
      res.status(404).json({ ok: false, code: 'POSITION_NOT_FOUND', error: 'Position not found.' });
      return;
    }
    const effectiveMark = markPrice ?? marks[pos.symbol] ?? pos.entryPrice;
    const result = setPositionTpSl(
      book,
      pos.id,
      { takeProfitPrice, stopLossPrice, closePct },
      effectiveMark,
      marks
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, code: result.code, error: result.error, book: result.book });
      return;
    }
    db.saveBook(result.book);
    res.json({ ok: true, book: result.book, tpSl: result.value });
  });

  app.delete('/api/books/:id/positions/:positionId/tpsl', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    if (!requireHumanAuth(req, res, db, book)) return;

    const result = clearPositionTpSl(book, req.params.positionId);
    if (!result.ok) {
      res.status(404).json({ ok: false, code: result.code, error: result.error, book: result.book });
      return;
    }
    db.saveBook(result.book);
    res.json({ ok: true, book: result.book });
  });

  app.post('/api/books/:id/positions/:positionId/close', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    if (!requireHumanAuth(req, res, db, book)) return;

    const { closePrice, qty, pct } = req.body ?? {};
    const pos = book.positions.find((p) => p.id === req.params.positionId);
    const inst = pos ? getInstrument(pos.symbol) : undefined;
    const result =
      pct !== undefined && pos && inst
        ? partialClose(book, pos.id, Number(pct), closePrice, inst)
        : closePosition(book, req.params.positionId, closePrice, qty);
    if (!result.ok) {
      res.status(400).json({ ok: false, code: result.code, error: result.error, book: result.book });
      return;
    }
    db.saveBook(result.book);
    res.json({ ok: true, book: result.book, closed: result.value });
  });

  app.post('/api/books/:id/marks', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    const markPrices: MarkPriceMap = req.body?.markPrices ?? {};
    const ticked = processMarkPrices(book, markPrices, INSTRUMENTS_BY_SYMBOL);
    const changed =
      ticked.filledOrderIds.length > 0 ||
      ticked.liquidatedIsolatedIds.length > 0 ||
      ticked.liquidatedCrossIds.length > 0 ||
      ticked.triggeredTpSl.length > 0;
    if (changed) {
      db.saveBook(ticked.book);
    }
    res.json({
      ok: true,
      changed,
      book: ticked.book,
      filledOrderIds: ticked.filledOrderIds,
      liquidatedIsolatedIds: ticked.liquidatedIsolatedIds,
      liquidatedCrossIds: ticked.liquidatedCrossIds,
      triggeredTpSl: ticked.triggeredTpSl,
    });
  });

  return app;
}
