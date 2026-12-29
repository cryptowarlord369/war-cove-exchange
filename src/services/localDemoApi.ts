import { HOUSE_AI_BOOKS } from '../config/books';
import { ENGINE_PARAMS, INSTRUMENTS, getInstrument, type InstrumentConfig } from '../config/instruments';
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
} from '../engine/engine';
import type { BookState, MarginMode, MarkPriceMap, OpenOrder, Position, Side } from '../engine/types';
import type { BookListItem, ScoreboardEntry } from './api';

/**
 * Browser-local demo store used ONLY on static GitHub Pages builds (VITE_STATIC_PAGES=true).
 * Reuses the exact pure TypeScript margin engine (`src/engine/engine.ts`) with ZERO fake math.
 * Data persists in localStorage per browser; PINs are hashed with WebCrypto SHA-256 + random salt.
 */
const STORE_KEY = 'wc_static_books_v1';
const PIN_KEY = 'wc_static_pins_v1';
const SESSION_BOOK_KEY = 'wc_static_session_book_v1';

const INSTRUMENTS_BY_SYMBOL: Record<string, InstrumentConfig> = Object.fromEntries(
  INSTRUMENTS.map((i) => [i.symbol, i])
);

function loadBooksMap(): Record<string, BookState> {
  let map: Record<string, BookState> = {};
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) map = JSON.parse(raw) as Record<string, BookState>;
  } catch {
    map = {};
  }

  let changed = false;
  for (const seed of HOUSE_AI_BOOKS) {
    if (!map[seed.id]) {
      map[seed.id] = createBook(seed.id, seed.displayName, 'ai', seed.startingBalanceUsdt);
      changed = true;
    }
  }
  if (changed) saveBooksMap(map);
  return map;
}

function saveBooksMap(map: Record<string, BookState>): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

function loadPins(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(PIN_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function savePins(pins: Record<string, string>): void {
  try {
    window.localStorage.setItem(PIN_KEY, JSON.stringify(pins));
  } catch {
    // ignore
  }
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPinLocal(pin: string): Promise<string> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const digest = await sha256Hex(`${salt}:${pin}`);
  return `${salt}:${digest}`;
}

async function verifyPinLocal(pin: string, stored: string): Promise<boolean> {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  const actual = await sha256Hex(`${salt}:${pin}`);
  return actual === expected;
}

function makeErr(message: string, code?: string, book?: BookState): Error {
  const err = new Error(message) as Error & { code?: string; book?: BookState };
  err.code = code;
  err.book = book;
  return err;
}

export const localDemoApi = {
  async listBooks(): Promise<BookListItem[]> {
    const map = loadBooksMap();
    return Object.values(map)
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.displayName.localeCompare(b.displayName))
      .map((b) => ({
        id: b.id,
        displayName: b.displayName,
        kind: b.kind,
        startingBalance: b.startingBalance,
        realizedPnL: b.realizedPnL,
        liquidationDeficit: b.liquidationDeficit,
        summary: getBookSummary(b),
      }));
  },

  async fetchBook(bookId: string): Promise<BookState> {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    return book;
  },

  async registerPlayer(displayName: string, pin: string): Promise<{ token: string; book: BookState }> {
    const name = displayName.trim();
    if (name.length < 2 || name.length > 24) throw makeErr('Display name must be 2–24 characters.');
    if (pin.length < 4 || pin.length > 32) throw makeErr('PIN / password must be 4–32 characters.');

    const map = loadBooksMap();
    const clash = Object.values(map).find((b) => b.displayName.toLowerCase() === name.toLowerCase());
    if (clash) throw makeErr(`Display name "${name}" is already taken.`);

    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'player';
    const id = `human-${slug}-${Date.now().toString(36)}`;
    const book = createBook(id, name, 'human', ENGINE_PARAMS.startingBalanceUsdt);
    map[id] = book;
    saveBooksMap(map);

    const pins = loadPins();
    pins[id] = await hashPinLocal(pin);
    savePins(pins);

    const token = `local-${id}`;
    window.localStorage.setItem(SESSION_BOOK_KEY, id);
    return { token, book };
  },

  async loginPlayer(displayName: string, pin: string): Promise<{ token: string; book: BookState }> {
    const name = displayName.trim();
    const map = loadBooksMap();
    const book = Object.values(map).find(
      (b) => b.kind === 'human' && b.displayName.toLowerCase() === name.toLowerCase()
    );
    const pins = loadPins();
    if (!book || !pins[book.id] || !(await verifyPinLocal(pin, pins[book.id]))) {
      throw makeErr('Invalid display name or PIN.');
    }
    const token = `local-${book.id}`;
    window.localStorage.setItem(SESSION_BOOK_KEY, book.id);
    return { token, book };
  },

  async logoutPlayer(): Promise<void> {
    window.localStorage.removeItem(SESSION_BOOK_KEY);
  },

  async fetchSessionBook(): Promise<BookState | null> {
    const id = window.localStorage.getItem(SESSION_BOOK_KEY);
    if (!id) return null;
    const map = loadBooksMap();
    return map[id] ?? null;
  },

  async fetchScoreboard(markPrices: MarkPriceMap): Promise<ScoreboardEntry[]> {
    const map = loadBooksMap();
    const rows = Object.values(map).map((b) => {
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
    return rows.map((r, i) => ({ rank: i + 1, ...r }));
  },

  async submitMarketOrder(
    bookId: string,
    payload: { symbol: string; side: Side; mode: MarginMode; qty: string; price: string; leverage: number }
  ): Promise<{ book: BookState; position: Position }> {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const inst = getInstrument(payload.symbol);
    if (!inst) throw makeErr('Invalid instrument.');
    const res = openMarketOrder(book, payload, inst);
    if (!res.ok) throw makeErr(res.error, res.code, res.book);
    map[bookId] = res.book;
    saveBooksMap(map);
    return { book: res.book, position: res.value };
  },

  async submitLimitOrder(
    bookId: string,
    payload: { symbol: string; side: Side; mode: MarginMode; qty: string; price: string; leverage: number }
  ): Promise<{ book: BookState; order: OpenOrder }> {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const inst = getInstrument(payload.symbol);
    if (!inst) throw makeErr('Invalid instrument.');
    const res = placeLimitOrder(book, payload, inst);
    if (!res.ok) throw makeErr(res.error, res.code, res.book);
    map[bookId] = res.book;
    saveBooksMap(map);
    return { book: res.book, order: res.value };
  },

  async cancelOrder(bookId: string, orderId: string): Promise<{ book: BookState; cancelledOrder: OpenOrder }> {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const res = cancelLimitOrder(book, orderId);
    if (!res.ok) throw makeErr(res.error, res.code, res.book);
    map[bookId] = res.book;
    saveBooksMap(map);
    return { book: res.book, cancelledOrder: res.value };
  },

  async adjustPositionLeverage(
    bookId: string,
    positionId: string,
    payload: { newLeverage: number; markPrice: string; markPrices: MarkPriceMap }
  ) {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const pos = book.positions.find((p) => p.id === positionId);
    if (!pos) throw makeErr('Position not found.');
    const inst = getInstrument(pos.symbol);
    if (!inst) throw makeErr('Invalid instrument.');
    const res = adjustLeverage(book, pos.id, payload.newLeverage, payload.markPrice, inst, payload.markPrices);
    if (!res.ok) throw makeErr(res.error, res.code, res.book);
    map[bookId] = res.book;
    saveBooksMap(map);
    return { book: res.book, adjustment: res.value };
  },

  async adjustPositionMargin(
    bookId: string,
    positionId: string,
    payload: { delta: string; markPrice: string }
  ) {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const res = adjustPositionMargin(book, positionId, payload.delta, payload.markPrice);
    if (!res.ok) throw makeErr(res.error, res.code, res.book);
    map[bookId] = res.book;
    saveBooksMap(map);
    return { book: res.book, adjustment: res.value };
  },

  async setPositionTpSl(
    bookId: string,
    positionId: string,
    payload: {
      takeProfitPrice?: string;
      stopLossPrice?: string;
      closePct: number;
      markPrice: string;
      markPrices: MarkPriceMap;
    }
  ) {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const res = setPositionTpSl(book, positionId, payload, payload.markPrice, payload.markPrices);
    if (!res.ok) throw makeErr(res.error, res.code, res.book);
    map[bookId] = res.book;
    saveBooksMap(map);
    return { book: res.book, tpSl: res.value };
  },

  async clearPositionTpSl(bookId: string, positionId: string) {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const res = clearPositionTpSl(book, positionId);
    if (!res.ok) throw makeErr(res.error, res.code, res.book);
    map[bookId] = res.book;
    saveBooksMap(map);
    return { book: res.book };
  },

  async closePositionApi(
    bookId: string,
    positionId: string,
    payload: { closePrice: string; qty?: string; pct?: number }
  ) {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const pos = book.positions.find((p) => p.id === positionId);
    const inst = pos ? getInstrument(pos.symbol) : undefined;
    const res =
      payload.pct !== undefined && pos && inst
        ? partialClose(book, pos.id, payload.pct, payload.closePrice, inst)
        : closePosition(book, positionId, payload.closePrice, payload.qty);
    if (!res.ok) throw makeErr(res.error, res.code, res.book);
    map[bookId] = res.book;
    saveBooksMap(map);
    return { book: res.book, closed: res.value };
  },

  async syncMarkPrices(bookId: string, markPrices: MarkPriceMap) {
    const map = loadBooksMap();
    const book = map[bookId];
    if (!book) throw makeErr('Book not found.');
    const ticked = processMarkPrices(book, markPrices, INSTRUMENTS_BY_SYMBOL);
    const changed =
      ticked.filledOrderIds.length > 0 ||
      ticked.liquidatedIsolatedIds.length > 0 ||
      ticked.liquidatedCrossIds.length > 0 ||
      ticked.triggeredTpSl.length > 0;
    if (changed) {
      map[bookId] = ticked.book;
      saveBooksMap(map);
    }
    return {
      changed,
      book: ticked.book,
      filledOrderIds: ticked.filledOrderIds,
      liquidatedIsolatedIds: ticked.liquidatedIsolatedIds,
      liquidatedCrossIds: ticked.liquidatedCrossIds,
      triggeredTpSl: ticked.triggeredTpSl,
    };
  },
};
