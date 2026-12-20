import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { HOUSE_AI_BOOKS } from '../src/config/books';
import { createBook } from '../src/engine/engine';
import type { BookState } from '../src/engine/types';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: typeof DatabaseSyncType };

export interface StoredBookRow {
  id: string;
  display_name: string;
  kind: 'ai' | 'human';
  pin_hash: string | null;
  state_json: string;
  updated_at: number;
}

export class ExchangeDb {
  readonly db: DatabaseSyncType;

  constructor(filename = 'war-cove.db') {
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedHouseBooks();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS books (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        kind TEXT NOT NULL CHECK(kind IN ('ai', 'human')),
        pin_hash TEXT,
        state_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        book_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
      );
    `);
  }

  private seedHouseBooks(): void {
    const check = this.db.prepare('SELECT id FROM books WHERE id = ?');
    const insert = this.db.prepare(`
      INSERT INTO books (id, display_name, kind, pin_hash, state_json, created_at, updated_at)
      VALUES (?, ?, 'ai', NULL, ?, ?, ?)
    `);
    const now = Date.now();
    for (const seed of HOUSE_AI_BOOKS) {
      const existing = check.get(seed.id);
      if (!existing) {
        const state = createBook(seed.id, seed.displayName, 'ai', seed.startingBalanceUsdt);
        insert.run(seed.id, seed.displayName, JSON.stringify(state), now, now);
      }
    }
  }

  listBookRows(): StoredBookRow[] {
    return this.db
      .prepare('SELECT id, display_name, kind, pin_hash, state_json, updated_at FROM books ORDER BY kind ASC, display_name ASC')
      .all() as unknown as StoredBookRow[];
  }

  listBooks(): BookState[] {
    return this.listBookRows().map((r) => JSON.parse(r.state_json) as BookState);
  }

  getBook(id: string): BookState | null {
    const row = this.db
      .prepare('SELECT state_json FROM books WHERE id = ?')
      .get(id) as { state_json: string } | undefined;
    return row ? (JSON.parse(row.state_json) as BookState) : null;
  }

  getBookRowByName(displayName: string): StoredBookRow | null {
    const row = this.db
      .prepare('SELECT id, display_name, kind, pin_hash, state_json, updated_at FROM books WHERE display_name = ? COLLATE NOCASE')
      .get(displayName) as unknown as StoredBookRow | undefined;
    return row ?? null;
  }

  saveBook(book: BookState): void {
    const now = Date.now();
    this.db
      .prepare('UPDATE books SET state_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(book), now, book.id);
  }

  createHumanBook(book: BookState, pinHash: string): void {
    const now = Date.now();
    this.db
      .prepare(`
        INSERT INTO books (id, display_name, kind, pin_hash, state_json, created_at, updated_at)
        VALUES (?, ?, 'human', ?, ?, ?, ?)
      `)
      .run(book.id, book.displayName, pinHash, JSON.stringify(book), now, now);
  }

  createSession(token: string, bookId: string): void {
    this.db
      .prepare('INSERT INTO sessions (token, book_id, created_at) VALUES (?, ?, ?)')
      .run(token, bookId, Date.now());
  }

  getBookIdBySession(token: string): string | null {
    const row = this.db
      .prepare('SELECT book_id FROM sessions WHERE token = ?')
      .get(token) as { book_id: string } | undefined;
    return row?.book_id ?? null;
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  close(): void {
    this.db.close();
  }
}
