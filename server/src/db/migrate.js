import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../config/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.join(__dirname, 'schema.sql');

export const SEED_AGENTS = [
  {
    name: 'Aarav Sharma',
    email: 'aarav@smartcall.dev',
    skills: ['FNO', 'ORDERS'],
    languages: ['HINDI', 'ENGLISH'],
    tier: 'L2',
    status: 'AVAILABLE',
  },
  {
    name: 'Priya Verma',
    email: 'priya@smartcall.dev',
    skills: ['KYC', 'PAYMENTS'],
    languages: ['HINDI', 'ENGLISH'],
    tier: 'L1',
    status: 'AVAILABLE',
  },
  {
    name: 'Rohan Kulkarni',
    email: 'rohan@smartcall.dev',
    skills: ['FNO', 'KYC'],
    languages: ['ENGLISH'],
    tier: 'L2',
    status: 'AVAILABLE',
  },
  {
    name: 'Sneha Nair',
    email: 'sneha@smartcall.dev',
    skills: ['ORDERS', 'PAYMENTS'],
    languages: ['HINDI'],
    tier: 'L1',
    status: 'AVAILABLE',
  },
  {
    name: 'Vikram Patel',
    email: 'vikram@smartcall.dev',
    skills: ['FNO', 'KYC', 'ORDERS', 'PAYMENTS'],
    languages: ['HINDI', 'ENGLISH'],
    tier: 'L2',
    status: 'OFFLINE',
  },
];

export async function ensureDatabaseSchema() {
  const sql = await fs.readFile(schemaPath, 'utf-8');
  await pool.query(sql);
  console.log('[DB] Schema migration verified successfully.');
}

export async function insertSeedAgents() {
  const insertQuery = `
    INSERT INTO agents (name, email, skills, languages, tier, status)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (email) DO NOTHING
  `;

  for (const agent of SEED_AGENTS) {
    await pool.query(insertQuery, [
      agent.name,
      agent.email,
      agent.skills,
      agent.languages,
      agent.tier,
      agent.status,
    ]);
  }
}

export async function ensureAgentsSeeded() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM agents');
  const existingCount = rows[0]?.count ?? 0;

  if (existingCount > 0) {
    console.log(`[DB] Agents table already has ${existingCount} rows. Skipping auto-seed.`);
    return { seeded: false, count: existingCount };
  }

  await insertSeedAgents();
  console.log(`[DB] Auto-seeded ${SEED_AGENTS.length} sample agents.`);
  return { seeded: true, count: SEED_AGENTS.length };
}
