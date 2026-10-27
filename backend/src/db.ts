import pg, { type PoolClient, type QueryResultRow } from "pg";
import type { Config } from "./config.js";

export function createPool(config: Config) {
  return new pg.Pool({
    connectionString: config.DATABASE_URL,
    ssl: config.DATABASE_TLS ? { rejectUnauthorized: true } : false,
    max: config.DATABASE_POOL_MAX, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000,
    statement_timeout: 30000, idle_in_transaction_session_timeout: 30000
  });
}
export type Database = ReturnType<typeof createPool>;
export type Connection = Database | PoolClient;
export async function one<T extends QueryResultRow>(db: Connection, sql: string, values: unknown[] = []): Promise<T | undefined> {
  return (await db.query<T>(sql, values)).rows[0];
}
export async function transaction<T>(db: Database, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
