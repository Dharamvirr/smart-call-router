import 'dotenv/config';
import { pool } from '../config/db.js';
import { insertSeedAgents } from './migrate.js';

async function seedAgents() {
  try {
    await insertSeedAgents();

    const { rows } = await pool.query(
      'SELECT id, name, email, skills, languages, tier, status FROM agents ORDER BY id ASC'
    );

    console.log('Seeded agents:');
    console.table(rows);
  } catch (err) {
    console.error('Failed to seed agents:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

seedAgents();
