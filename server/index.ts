import path from 'node:path';
import { createApiApp } from './app';
import { ExchangeDb } from './db';

const PORT = Number(process.env.PORT ?? 3001);
const DB_PATH = process.env.WC_DB_PATH ?? path.resolve(process.cwd(), 'war-cove.db');

const db = new ExchangeDb(DB_PATH);
const app = createApiApp(db);

app.listen(PORT, '127.0.0.1', () => {
  console.log(`WAR COVE EXCHANGE API listening on http://127.0.0.1:${PORT} (DB: ${DB_PATH})`);
});
