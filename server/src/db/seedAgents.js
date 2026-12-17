import 'dotenv/config';
import { pool } from '../config/db.js';

const SEED_AGENTS = [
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

async function seedAgents() {
  try {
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
