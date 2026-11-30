import pg from 'pg';
import { config } from '../config.js';

// Single pool for the API, connected as the restricted app role (SRS-A-002).
let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({ connectionString: config.db.appUrl(), max: 10 });
    // An idle connection can be killed by a Postgres restart or failover (57P01). Without a
    // listener, pg's 'error' event crashes the process. The pool already discards the dead
    // client and opens a new one on the next query, so log it and carry on (SRS-N-005).
    pool.on('error', (err) => {
      console.warn(`[db] idle connection dropped (${(err as any).code ?? ''} ${err.message}); the pool will reconnect`);
    });
  }
  return pool;
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export type Queryable = Pick<pg.Pool, 'query'> | pg.PoolClient;

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
