import express from 'express';
import { INSTRUMENTS, getInstrument, type InstrumentConfig } from '../src/config/instruments';
import {
  adjustLeverage,
  cancelLimitOrder,
  closePosition,
  getBookSummary,
  openMarketOrder,
  placeLimitOrder,
  processMarkPrices,
} from '../src/engine/engine';
import type { MarginMode, MarkPriceMap, Side } from '../src/engine/types';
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

export function createApiApp(db: ExchangeDb): express.Express {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'war-cove-exchange-api' });
  });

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

  app.post('/api/books/:id/positions/:positionId/close', (req, res) => {
    const book = db.getBook(req.params.id);
    if (!book) {
      res.status(404).json({ ok: false, error: 'Book not found.' });
      return;
    }
    const { closePrice, qty } = req.body ?? {};
    const result = closePosition(book, req.params.positionId, closePrice, qty);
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
      ticked.liquidatedCrossIds.length > 0;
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
    });
  });

  return app;
}
