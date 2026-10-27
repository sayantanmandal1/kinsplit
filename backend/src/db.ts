import pg, { type PoolClient, type QueryResultRow } from "pg";
import type { Config } from "./config.js";

export function connectionOptions(config: Pick<Config, "DATABASE_URL" | "DATABASE_TLS" | "DATABASE_CA_CERT">): pg.PoolConfig {
  const url = new URL(config.DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("DATABASE_URL must use PostgreSQL.");
  // SECURITY_NOTE: URL parameters must not override explicit certificate verification.
  for (const key of ["sslmode", "sslcert", "sslkey", "sslrootcert", "ssl", "sslnegotiation"]) {
    url.searchParams.delete(key);
  }
  return {
    connectionString: url.toString(),
    ssl: config.DATABASE_TLS
      ? { rejectUnauthorized: true, ...(config.DATABASE_CA_CERT ? { ca: config.DATABASE_CA_CERT } : {}) }
      : false
  };
}

export function createPool(config: Config) {
  return new pg.Pool({
    ...connectionOptions(config),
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
