import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import { env } from '../config/env.js';

export const pool = new Pool({ connectionString: env.DATABASE_URL });
pool.on('error', (err) => {
  console.error('Unexpected idle PostgreSQL client error:', err.message);
});

export function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  return pool.query<T>(text, values);
}
