import type { BookState, BookSummary, MarginMode, MarkPriceMap, OpenOrder, Position, Side } from '../engine/types';

export interface BookListItem {
  id: string;
  displayName: string;
  kind: 'ai' | 'human';
  startingBalance: string;
  realizedPnL: string;
  liquidationDeficit: string;
  summary: BookSummary;
}

export interface ApiResult<T> {
  ok: boolean;
  error?: string;
  code?: string;
  book?: BookState;
  data?: T;
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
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

export async function listBooks(): Promise<BookListItem[]> {
  const res = await req<{ books: BookListItem[] }>('/api/books');
  return res.books;
}

export async function fetchBook(bookId: string): Promise<BookState> {
  const res = await req<{ ok: true; book: BookState }>(`/api/books/${encodeURIComponent(bookId)}`);
  return res.book;
}

export async function submitMarketOrder(
  bookId: string,
  payload: { symbol: string; side: Side; mode: MarginMode; qty: string; price: string; leverage: number }
): Promise<{ book: BookState; position: Position }> {
  return req(`/api/books/${encodeURIComponent(bookId)}/orders/market`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitLimitOrder(
  bookId: string,
  payload: { symbol: string; side: Side; mode: MarginMode; qty: string; price: string; leverage: number }
): Promise<{ book: BookState; order: OpenOrder }> {
  return req(`/api/books/${encodeURIComponent(bookId)}/orders/limit`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function cancelOrder(
  bookId: string,
  orderId: string
): Promise<{ book: BookState; cancelledOrder: OpenOrder }> {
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
  return req(`/api/books/${encodeURIComponent(bookId)}/positions/${encodeURIComponent(positionId)}/leverage`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function closePositionApi(
  bookId: string,
  positionId: string,
  payload: { closePrice: string; qty?: string }
): Promise<{
  book: BookState;
  closed: { realizedPnL: string; closedQty: string; releasedMargin: string };
}> {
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
}> {
  return req(`/api/books/${encodeURIComponent(bookId)}/marks`, {
    method: 'POST',
    body: JSON.stringify({ markPrices }),
  });
}
