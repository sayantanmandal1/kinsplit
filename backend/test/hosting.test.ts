import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import Fastify from "fastify";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { functionHandler } from "../src/function.js";

test("function adapter initializes once and handles HTTP bodies, cookies and binary downloads", async t => {
  const app = Fastify();
  app.post("/echo", async request => ({ input: request.body }));
  app.get("/report", async (_request, reply) => reply.header("set-cookie", "test=value; HttpOnly").type("application/pdf").send(Buffer.from("%PDF-fixture")));
  let starts = 0;
  const handler = functionHandler(async () => { starts++; await app.ready(); return app; });
  const server = createServer((req, res) => { void handler(req, res); });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.close(); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const [echo, report] = await Promise.all([
    fetch(`${url}/echo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount: 100 }) }),
    fetch(`${url}/report`)
  ]);
  assert.deepEqual(await echo.json(), { input: { amount: 100 } });
  assert.equal(await report.text(), "%PDF-fixture");
  assert.match(report.headers.get("set-cookie") ?? "", /HttpOnly/);
  assert.equal(starts, 1);
});

test("serverless instances share route-isolated quotas and authenticate scheduled cleanup", async t => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test", CRON_SECRET: randomBytes(32).toString("hex") });
  const schema = `hosting_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString: config.DATABASE_URL });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const db = new pg.Pool({ connectionString: config.DATABASE_URL, options: `-c search_path=${schema}` });
  await db.query(await readFile(new URL("../src/schema.sql", import.meta.url), "utf8"));
  const first = await buildApp(config, db), second = await buildApp(config, db);
  t.after(async () => { await first.close(); await second.close(); await db.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end(); });
  for (let i = 0; i < 8; i++) {
    const response = await (i % 2 ? first : second).inject({ method: "POST", url: "/auth/login", payload: {} });
    assert.equal(response.statusCode, 400, response.body);
  }
  assert.equal((await second.inject({ method: "POST", url: "/auth/login", payload: {} })).statusCode, 429);
  assert.equal((await first.inject({ method: "POST", url: "/account/delete/request", payload: {} })).statusCode, 400);
  assert.equal((await first.inject("/internal/maintenance")).statusCode, 401);
  const authorized = await second.inject({ url: "/internal/maintenance", headers: { authorization: `Bearer ${config.CRON_SECRET}` } });
  assert.equal(authorized.statusCode, 200, authorized.body);
  const key = await db.query<{ key: string }>("SELECT key FROM rate_limits LIMIT 1");
  assert.match(key.rows[0]!.key, /^[a-f0-9]{64}$/);
});
