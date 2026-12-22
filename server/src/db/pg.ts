import { Pool } from 'pg';
import { ENV } from '../config/env.js';

/**
 * Postgres access layer.
 *
 * The store keeps writing SQL with `?` placeholders so the statements stay
 * readable next to the code that builds them; `toPg` rewrites them to `$1..$n`
 * before they reach the driver. Quoted string literals are left alone.
 */

export const pool = new Pool({
  connectionString: ENV.DATABASE_URL,
  max: ENV.PG_POOL_MAX,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
  ssl: ENV.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
});

export type Queryable = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>;
};

export function toPg(sql: string): string {
  let out = '';
  let index = 0;
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    if (quote) {
      out += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      out += char;
      continue;
    }
    if (char === '?') {
      index += 1;
      out += `$${index}`;
      continue;
    }
    out += char;
  }
  return out;
}

export async function all<T = any>(sql: string, params: unknown[] = [], q: Queryable = pool): Promise<T[]> {
  const result = await q.query(toPg(sql), params);
  return result.rows as T[];
}

export async function one<T = any>(sql: string, params: unknown[] = [], q: Queryable = pool): Promise<T | undefined> {
  const rows = await all<T>(sql, params, q);
  return rows[0];
}

export async function run(sql: string, params: unknown[] = [], q: Queryable = pool): Promise<number> {
  const result = await q.query(toPg(sql), params);
  return result.rowCount ?? 0;
}

/** Runs `fn` inside a transaction; rolls back on any throw. */
export async function tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client as unknown as Queryable);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* the connection is already gone; the original error is the useful one */
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function isDatabaseReachable(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
