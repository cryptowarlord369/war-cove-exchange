import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../app';
import { hashPin, verifyPin } from '../auth';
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

describe('Phase 4 Auth, Cross-Book Isolation & Unified Scoreboard', () => {
  let tmpDir = '';
  let handle: Awaited<ReturnType<typeof startServer>> | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'warcove-auth-'));
    handle = await startServer(path.join(tmpDir, 'test.db'));
  });

  afterEach(async () => {
    if (handle) {
      await new Promise<void>((resolve) => handle!.server.close(() => resolve()));
      handle.db.close();
      handle = null;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('hashes PINs with random salt and verifies in constant time', () => {
    const h1 = hashPin('4829');
    const h2 = hashPin('4829');
    expect(h1).not.toBe(h2); // random per-user salt
    expect(h1).not.toContain('4829');
    expect(verifyPin('4829', h1)).toBe(true);
    expect(verifyPin('4820', h1)).toBe(false);
    expect(verifyPin('4829', 'malformed')).toBe(false);
  });

  it('registers human players at 10,000 USDT, hides pin hashes, rejects duplicates and wrong PINs', async () => {
    const reg = await fetch(`${handle!.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Pops', pin: '1234' }),
    });
    expect(reg.status).toBe(201);
    const regJson = await reg.json();
    expect(regJson.book.kind).toBe('human');
    expect(regJson.book.walletBalance).toBe('10000.00000000');
    expect(regJson.token).toBeTruthy();
    // Never expose plaintext pin or hash
    const rawStr = JSON.stringify(regJson);
    expect(rawStr).not.toContain('1234');
    expect(rawStr).not.toContain('pin_hash');

    // Stored in SQLite hashed, never plaintext
    const stored = handle!.db.getBookRowByName('pops');
    expect(stored).not.toBeNull();
    expect(stored!.pin_hash).not.toBe('1234');
    expect(stored!.pin_hash).toContain(':');

    // Duplicate human name (case-insensitive) rejected
    const dupHuman = await fetch(`${handle!.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'pops', pin: '9999' }),
    });
    expect(dupHuman.status).toBe(409);

    // Colliding with AI house book name rejected
    const dupAi = await fetch(`${handle!.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'AstraTrainee', pin: '9999' }),
    });
    expect(dupAi.status).toBe(409);

    // Wrong PIN rejected
    const badLogin = await fetch(`${handle!.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Pops', pin: '0000' }),
    });
    expect(badLogin.status).toBe(401);

    // AI book login rejected
    const aiLogin = await fetch(`${handle!.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'AstraTrainee', pin: '1234' }),
    });
    expect(aiLogin.status).toBe(401);

    // Valid login + /me + logout
    const okLogin = await fetch(`${handle!.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Pops', pin: '1234' }),
    });
    expect(okLogin.status).toBe(200);
    const loginJson = await okLogin.json();

    const meRes = await fetch(`${handle!.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    expect(meRes.status).toBe(200);

    await fetch(`${handle!.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    const afterLogout = await fetch(`${handle!.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    expect(afterLogout.status).toBe(401);
  });

  it('enforces cross-book isolation on human books and ranks AI + human books together on scoreboard', async () => {
    const p1 = await (
      await fetch(`${handle!.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Alice', pin: '1111' }),
      })
    ).json();
    const p2 = await (
      await fetch(`${handle!.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Bob', pin: '2222' }),
      })
    ).json();

    // No token -> rejected (401)
    const noAuth = await fetch(`${handle!.baseUrl}/api/books/${p1.book.id}/orders/market`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 }),
    });
    expect(noAuth.status).toBe(401);

    // Bob's token on Alice's book -> forbidden (403)
    const wrongUser = await fetch(`${handle!.baseUrl}/api/books/${p1.book.id}/orders/market`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 }),
    });
    expect(wrongUser.status).toBe(403);

    // Alice opens Long 10 LTC @ 100
    const aliceOpen = await fetch(`${handle!.baseUrl}/api/books/${p1.book.id}/orders/market`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ symbol: 'LTCUSDT', side: 'long', mode: 'isolated', qty: '10', price: '100', leverage: 10 }),
    });
    expect(aliceOpen.status).toBe(200);

    // Unified scoreboard with LTC mark at 120 -> Alice has +200 uPnL = 10,200 equity -> Rank #1!
    const sbRes = await fetch(`${handle!.baseUrl}/api/scoreboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markPrices: { LTCUSDT: '120' } }),
    });
    const sb = await sbRes.json();
    expect(sb.entries).toHaveLength(8); // 6 AI + 2 human
    expect(sb.entries[0].displayName).toBe('Alice');
    expect(sb.entries[0].kind).toBe('human');
    expect(sb.entries[0].rank).toBe(1);
    expect(sb.entries[0].openUPnL).toBe('200.00000000');
    expect(sb.entries[0].totalEquity).toBe('10200.00000000');
    expect(sb.entries[0].openPositionCount).toBe(1);
    // Ensure no pin_hash leaked anywhere in scoreboard
    expect(JSON.stringify(sb)).not.toContain('pin_hash');
  });
});
