import type { TriggeredTpSlEvent } from '../engine/engine';
import type { BookState, BookSummary, MarginMode, MarkPriceMap, OpenOrder, Position, PositionTpSl, Side } from '../engine/types';
import { localDemoApi } from './localDemoApi';

export const IS_STATIC_PAGES = import.meta.env.VITE_STATIC_PAGES === 'true';

export interface BookListItem {
  id: string;
  displayName: string;
  kind: 'ai' | 'human';
  startingBalance: string;
  realizedPnL: string;
  liquidationDeficit: string;
  summary: BookSummary;
}

export interface ScoreboardEntry {
  rank: number;
  id: string;
  displayName: string;
  kind: 'ai' | 'human';
  walletBalance: string;
  realizedPnL: string;
  openUPnL: string;
  totalEquity: string;
  availableBalance: string;
  openPositionCount: number;
  openOrderCount: number;
}

const SESSION_KEY = 'wc_session_token';

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(SESSION_KEY, token);
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore storage failures
  }
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const authHeader: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...authHeader, ...(init?.headers ?? {}) },
  });
  const json = await res.json();
  if (!res.ok) {
    const err = new Error(json?.error ?? `HTTP ${res.status}`) as Error & { code?: string; book?: BookState };
    err.code = json?.code;
    err.book = json?.book;
    throw err;
  }
  return json as T;
}

export async function registerPlayer(
  displayName: string,
  pin: string
): Promise<{ token: string; book: BookState }> {
  if (IS_STATIC_PAGES) {
    const res = await localDemoApi.registerPlayer(displayName, pin);
    setStoredToken(res.token);
    return res;
  }
  const res = await req<{ ok: true; token: string; book: BookState }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ displayName, pin }),
  });
  setStoredToken(res.token);
  return { token: res.token, book: res.book };
}

export async function loginPlayer(
  displayName: string,
  pin: string
): Promise<{ token: string; book: BookState }> {
  if (IS_STATIC_PAGES) {
    const res = await localDemoApi.loginPlayer(displayName, pin);
    setStoredToken(res.token);
    return res;
  }
  const res = await req<{ ok: true; token: string; book: BookState }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ displayName, pin }),
  });
  setStoredToken(res.token);
  return { token: res.token, book: res.book };
}

export async function logoutPlayer(): Promise<void> {
  if (IS_STATIC_PAGES) {
    await localDemoApi.logoutPlayer();
    setStoredToken(null);
    return;
  }
  try {
    await req('/api/auth/logout', { method: 'POST' });
  } catch {
    // clear local session even if server already dropped it
  }
  setStoredToken(null);
}

export async function fetchSessionBook(): Promise<BookState | null> {
  if (IS_STATIC_PAGES) return localDemoApi.fetchSessionBook();
  if (!getStoredToken()) return null;
  try {
    const res = await req<{ ok: true; book: BookState }>('/api/auth/me');
    return res.book;
  } catch {
    setStoredToken(null);
    return null;
  }
}

export async function fetchScoreboard(markPrices: MarkPriceMap): Promise<ScoreboardEntry[]> {
  if (IS_STATIC_PAGES) return localDemoApi.fetchScoreboard(markPrices);
  const res = await req<{ ok: true; entries: ScoreboardEntry[] }>('/api/scoreboard', {
    method: 'POST',
    body: JSON.stringify({ markPrices }),
  });
  return res.entries;
}

export async function listBooks(): Promise<BookListItem[]> {
  if (IS_STATIC_PAGES) return localDemoApi.listBooks();
  const res = await req<{ books: BookListItem[] }>('/api/books');
  return res.books;
}

export async function fetchBook(bookId: string): Promise<BookState> {
  if (IS_STATIC_PAGES) return localDemoApi.fetchBook(bookId);
  const res = await req<{ ok: true; book: BookState }>(`/api/books/${encodeURIComponent(bookId)}`);
  return res.book;
}

export async function submitMarketOrder(
  bookId: string,
  payload: { symbol: string; side: Side; mode: MarginMode; qty: string; price: string; leverage: number }
): Promise<{ book: BookState; position: Position }> {
  if (IS_STATIC_PAGES) return localDemoApi.submitMarketOrder(bookId, payload);
  return req(`/api/books/${encodeURIComponent(bookId)}/orders/market`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitLimitOrder(
  bookId: string,
  payload: { symbol: string; side: Side; mode: MarginMode; qty: string; price: string; leverage: number }
): Promise<{ book: BookState; order: OpenOrder }> {
  if (IS_STATIC_PAGES) return localDemoApi.submitLimitOrder(bookId, payload);
  return req(`/api/books/${encodeURIComponent(bookId)}/orders/limit`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function cancelOrder(
  bookId: string,
  orderId: string
): Promise<{ book: BookState; cancelledOrder: OpenOrder }> {
  if (IS_STATIC_PAGES) return localDemoApi.cancelOrder(bookId, orderId);
  return req(`/api/books/${encodeURIComponent(bookId)}/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
  });
}

export async function adjustPositionLeverage(
  bookId: string,
  positionId: string,
  payload: { newLeverage: number; markPrice: string; markPrices: MarkPriceMap }
): Promise<{
  book: BookState;
  adjustment: {
    oldLeverage: number;
    newLeverage: number;
    marginDelta: string;
    oldMargin: string;
    newMargin: string;
    oldLiqPrice: string | null;
    newLiqPrice: string | null;
  };
}> {
  if (IS_STATIC_PAGES) return localDemoApi.adjustPositionLeverage(bookId, positionId, payload);
  return req(`/api/books/${encodeURIComponent(bookId)}/positions/${encodeURIComponent(positionId)}/leverage`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function adjustPositionMarginApi(
  bookId: string,
  positionId: string,
  payload: { delta: string; markPrice: string }
): Promise<{
  book: BookState;
  adjustment: {
    oldMargin: string;
    newMargin: string;
    marginDelta: string;
    oldLiqPrice: string | null;
    newLiqPrice: string | null;
  };
}> {
  if (IS_STATIC_PAGES) return localDemoApi.adjustPositionMargin(bookId, positionId, payload);
  return req(`/api/books/${encodeURIComponent(bookId)}/positions/${encodeURIComponent(positionId)}/margin`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function setPositionTpSlApi(
  bookId: string,
  positionId: string,
  payload: {
    takeProfitPrice?: string;
    stopLossPrice?: string;
    closePct: number;
    markPrice: string;
    markPrices: MarkPriceMap;
  }
): Promise<{ book: BookState; tpSl: PositionTpSl }> {
  if (IS_STATIC_PAGES) return localDemoApi.setPositionTpSl(bookId, positionId, payload);
  return req(`/api/books/${encodeURIComponent(bookId)}/positions/${encodeURIComponent(positionId)}/tpsl`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function clearPositionTpSlApi(
  bookId: string,
  positionId: string
): Promise<{ book: BookState }> {
  if (IS_STATIC_PAGES) return localDemoApi.clearPositionTpSl(bookId, positionId);
  return req(`/api/books/${encodeURIComponent(bookId)}/positions/${encodeURIComponent(positionId)}/tpsl`, {
    method: 'DELETE',
  });
}

export async function closePositionApi(
  bookId: string,
  positionId: string,
  payload: { closePrice: string; qty?: string; pct?: number }
): Promise<{
  book: BookState;
  closed: { realizedPnL: string; closedQty: string; releasedMargin: string; isFull?: boolean };
}> {
  if (IS_STATIC_PAGES) return localDemoApi.closePositionApi(bookId, positionId, payload);
  return req(`/api/books/${encodeURIComponent(bookId)}/positions/${encodeURIComponent(positionId)}/close`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function syncMarkPrices(
  bookId: string,
  markPrices: MarkPriceMap
): Promise<{
  changed: boolean;
  book: BookState;
  filledOrderIds: string[];
  liquidatedIsolatedIds: string[];
  liquidatedCrossIds: string[];
  triggeredTpSl: TriggeredTpSlEvent[];
}> {
  if (IS_STATIC_PAGES) return localDemoApi.syncMarkPrices(bookId, markPrices);
  return req(`/api/books/${encodeURIComponent(bookId)}/marks`, {
    method: 'POST',
    body: JSON.stringify({ markPrices }),
  });
}
