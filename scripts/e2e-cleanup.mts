import { existsSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";

export default async function cleanup() {
  const file = join(".tools", "e2e-schema.json");
  if (!existsSync(file)) return;
  const env = join("backend", ".env");
  if (existsSync(env)) process.loadEnvFile(env);
  const { schema } = JSON.parse(await readFile(file, "utf8")) as { schema: string };
  if (!/^e2e_[a-f0-9]{20}$/.test(schema)) throw new Error("Invalid isolated test schema identifier.");
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try { await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await unlink(file); }
  finally { await db.end(); }
}
