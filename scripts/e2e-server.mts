import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import pg from "pg";
import { buildApp } from "../backend/src/app.js";
import { loadConfig } from "../backend/src/config.js";

// SECURITY_NOTE: isolated local fixture process, never imported by either deployment entry point.
if (process.env.NODE_ENV === "production") throw new Error("Never run the E2E fixture against production.");
const config = loadConfig({ ...process.env, NODE_ENV: "test", WEB_ORIGIN: "http://127.0.0.1:4173", PUBLIC_WEB_URL: "http://127.0.0.1:4173", SUPPORT_ENABLED: "false", PROXY_SHARED_SECRET: process.env.E2E_PROXY_SHARED_SECRET || "" });
const schema = `e2e_${randomBytes(10).toString("hex")}`;
await mkdir(".tools", { recursive: true });
await writeFile(".tools/e2e-schema.json", JSON.stringify({ schema }));
const admin = new pg.Pool({ connectionString: config.DATABASE_URL });
await admin.query(`CREATE SCHEMA "${schema}"`);
const db = new pg.Pool({ connectionString: config.DATABASE_URL, options: `-c search_path=${schema}` });
const mail: { to: string; text: string }[] = [];
const app = await buildApp(config, db, async (to, _subject, text) => { mail.push({ to, text }); });
const inbox = createServer((request, response) => {
  const email = new URL(request.url ?? "/", "http://127.0.0.1").searchParams.get("email");
  response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(mail.filter(message => message.to === email)));
});
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  inbox.closeAllConnections(); inbox.close();
  await app.close(); await db.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end();
}
process.once("SIGINT", () => { void stop(); });
process.once("SIGTERM", () => { void stop(); });
try {
  await db.query(await readFile(new URL("../backend/src/schema.sql", import.meta.url), "utf8"));
  const registration = await app.inject({ method: "POST", url: "/auth/register", payload: { displayName: "Native tester", email: "native@example.com", password: "E2E-only-password-for-testing-42" } });
  if (registration.statusCode !== 202) throw new Error("Native test account setup failed.");
  const verification = mail.find(message => message.to === "native@example.com")?.text.match(/verify=([A-Za-z0-9_-]+)/)?.[1];
  if (!verification || (await app.inject({ method: "POST", url: "/auth/verify", payload: { token: verification } })).statusCode !== 200) throw new Error("Native test verification failed.");
  await new Promise<void>(resolve => inbox.listen(3102, "127.0.0.1", resolve));
  await app.listen({ port: 3101, host: "127.0.0.1" });
} catch (error) { await stop(); throw error; }
