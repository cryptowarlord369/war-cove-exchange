import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../app';
import { ExchangeDb } from '../db';

async function startServer(dbPath: string): Promise<{ db: ExchangeDb; server: Server; baseUrl: string }> {
  const db = new ExchangeDb(dbPath);
  const app = createApiApp(db);
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { db, server, baseUrl: `http://127.0.0.1:${port}` };
}

async function stopServer(handle: { db: ExchangeDb; server: Server }) {
  await new Promise<void>((resolve) => handle.server.close(() => resolve()));
  handle.db.close();
}

describe('Phase 3 API + SQLite Persistence Integration', () => {
  let tmpDir = '';
  let dbPath = '';
  let handle: Awaited<ReturnType<typeof startServer>> | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'warcove-test-'));
    dbPath = path.join(tmpDir, 'test.db');
    handle = await startServer(dbPath);
  });

  afterEach(async () => {
    if (handle) {
      await stopServer(handle);
      handle = null;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('seeds all 6 real house AI books at 10,000 USDT', async () => {
    const res = await fetch(`${handle!.baseUrl}/api/books`);
    expect(res.ok).toBe(true);
    const json = await res.json();
    const names = json.books.map((b: { displayName: string }) => b.displayName).sort();
    expect(names).toEqual([
      'AstraTrainee',
      'CWL_DaniTrainee',
      'CWL_JettTrainee',
      'CWL_LexaTrainee',
      'CWL_LyraTrainee',
      'CryptoWarLord369',
    ]);
    for (const b of json.books) {
      expect(b.summary.walletBalance).toBe('10000.00000000');
      expect(b.kind).toBe('ai');
    }
  });

  it('executes market order, adjusts leverage moving margin, persists across restart, and closes cleanly', async () => {
    const bookId = 'ai-cryptowarlord369';

    // Open isolated LTC Long 10 @ 100, 10x -> IM = 100
    const openRes = await fetch(`${handle!.baseUrl}/api/books/${bookId}/orders/market`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 }),
    });
    expect(openRes.status).toBe(200);
    const opened = await openRes.json();
    expect(opened.ok).toBe(true);
    const posId = opened.position.id;

    // Lower leverage 10x -> 5x (pulls +100 USDT from available)
    const levRes = await fetch(`${handle!.baseUrl}/api/books/${bookId}/positions/${posId}/leverage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newLeverage: 5, markPrice: '100', markPrices: { LTCUSDT: '100' } }),
    });
    expect(levRes.status).toBe(200);
    const levJson = await levRes.json();
    expect(levJson.adjustment.marginDelta).toBe('100.00000000');
    expect(levJson.adjustment.newMargin).toBe('200.00000000');

    // Simulate full server + SQLite restart!
    await stopServer(handle!);
    handle = await startServer(dbPath);

    const afterRestart = await (await fetch(`${handle.baseUrl}/api/books/${bookId}`)).json();
    expect(afterRestart.book.positions).toHaveLength(1);
    expect(afterRestart.book.positions[0].leverage).toBe(5);
    expect(afterRestart.book.positions[0].margin).toBe('200.00000000');
    expect(afterRestart.book.ledger.length).toBeGreaterThanOrEqual(2);

    // Close at 110 -> +100 USDT realized P&L
    const closeRes = await fetch(`${handle.baseUrl}/api/books/${bookId}/positions/${posId}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ closePrice: '110' }),
    });
    expect(closeRes.status).toBe(200);
    const closed = await closeRes.json();
    expect(closed.closed.realizedPnL).toBe('100.00000000');
    expect(closed.book.walletBalance).toBe('10100.00000000');
    expect(closed.book.positions).toHaveLength(0);
  });

  it('places, cancels, auto-fills limit orders, and triggers isolated liquidation via /marks', async () => {
    const bookId = 'ai-astratrainee';

    // Place & cancel limit order
    const limRes = await fetch(`${handle!.baseUrl}/api/books/${bookId}/orders/limit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'LTCUSDT', side: 'short', mode: 'isolated', qty: '10', price: '110', leverage: 10 }),
    });
    const lim = await limRes.json();
    expect(limRes.status).toBe(200);
    expect(lim.order.reservedMargin).toBe('110.00000000');

    const cancelRes = await fetch(`${handle!.baseUrl}/api/books/${bookId}/orders/${lim.order.id}`, {
      method: 'DELETE',
    });
    expect(cancelRes.status).toBe(200);
    const cancelled = await cancelRes.json();
    expect(cancelled.book.openOrders).toHaveLength(0);

    // Place limit LONG @ 100, trigger via mark = 99
    const lim2Res = await fetch(`${handle!.baseUrl}/api/books/${bookId}/orders/limit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 }),
    });
    const lim2 = await lim2Res.json();

    const fillTick = await (
      await fetch(`${handle!.baseUrl}/api/books/${bookId}/marks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markPrices: { LTCUSDT: '99' } }),
      })
    ).json();
    expect(fillTick.changed).toBe(true);
    expect(fillTick.filledOrderIds).toEqual([lim2.order.id]);
    expect(fillTick.book.positions).toHaveLength(1);

    // Crash mark below isolated liq (~90.45) -> liquidate ONLY that position!
    const liqTick = await (
      await fetch(`${handle!.baseUrl}/api/books/${bookId}/marks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markPrices: { LTCUSDT: '89' } }),
      })
    ).json();
    expect(liqTick.changed).toBe(true);
    expect(liqTick.liquidatedIsolatedIds).toHaveLength(1);
    expect(liqTick.book.positions).toHaveLength(0);
    expect(liqTick.book.walletBalance).toBe('9900.00000000');
  });

  it('rejects leverage over instrument cap (51x on LTCUSDT)', async () => {
    const res = await fetch(`${handle!.baseUrl}/api/books/ai-lyratrainee/orders/market`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '1', price: '100', leverage: 51 }),
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe('INVALID_LEVERAGE');
  });
});
