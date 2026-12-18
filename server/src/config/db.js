import pg from 'pg';

const { Pool } = pg;

const databaseUrl = process.env.DATABASE_URL || '';
const isLocalOrDockerDb =
  databaseUrl.includes('localhost') ||
  databaseUrl.includes('127.0.0.1') ||
  databaseUrl.includes('@postgres:') ||
  databaseUrl.includes('sslmode=disable');

const useSsl =
  databaseUrl.includes('sslmode=require') ||
  databaseUrl.includes('sslmode=verify') ||
  databaseUrl.includes('ssl=true') ||
  (Boolean(databaseUrl) && !isLocalOrDockerDb);

export const pool = new Pool({
  connectionString: databaseUrl,
  ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

export async function checkDbConnection() {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    console.error('PostgreSQL connection check failed:', err.message);
    throw err;
  }
}
