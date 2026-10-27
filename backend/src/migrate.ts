import { readFile } from "node:fs/promises";
import { loadConfig } from "./config.js";
import { createPool, transaction } from "./db.js";

const db = createPool(loadConfig(process.env));
try {
  await transaction(db, async client => {
    await client.query("SELECT pg_advisory_xact_lock(68432201)");
    await client.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
  });
  console.log("Database migrations through version 3 applied.");
} finally { await db.end(); }
