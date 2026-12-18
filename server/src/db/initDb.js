import 'dotenv/config';
import { pool } from '../config/db.js';
import { ensureDatabaseSchema } from './migrate.js';

async function initDb() {
  try {
    await ensureDatabaseSchema();
  } catch (err) {
    console.error('Failed to initialize database schema:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

initDb();
