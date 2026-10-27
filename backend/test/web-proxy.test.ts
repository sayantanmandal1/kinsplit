import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, createHmac } from "node:crypto";
import proxy from "../../web/api/proxy.js";

test("web proxy forwards cookies, signed identity and binary reports only to the configured HTTPS API", async t => {
  const saved = { API_ORIGIN: process.env.API_ORIGIN, PUBLIC_WEB_URL: process.env.PUBLIC_WEB_URL, PROXY_SHARED_SECRET: process.env.PROXY_SHARED_SECRET };
  const secret = randomBytes(32).toString("hex");
  process.env.API_ORIGIN = "https://api.example.com";
  process.env.PUBLIC_WEB_URL = "https://web.example.com";
  process.env.PROXY_SHARED_SECRET = secret;
  const originalFetch = globalThis.fetch;
  let upstreamCalls = 0;
  globalThis.fetch = async (target, options) => {
    upstreamCalls++;
    assert.equal(String(target), "https://api.example.com/groups/report?limit=10");
    const headers = new Headers(options?.headers);
    assert.equal(headers.get("cookie"), "ks_session=fixture");
    assert.equal(headers.get("origin"), "https://web.example.com");
    const stamp = headers.get("x-ks-timestamp");
    assert.equal(headers.get("x-ks-signature"), createHmac("sha256", secret).update(`${stamp}:192.0.2.1`).digest("hex"));
    return new Response("%PDF-fixture", { headers: { "content-type": "application/pdf", "set-cookie": "ks_session=renewed; HttpOnly", "content-disposition": "attachment; filename=test.pdf" } });
  };
  const server = createServer((request, response) => { void proxy(request, response); });
  t.after(async () => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const headers = { origin: "https://web.example.com", "x-forwarded-for": "192.0.2.1", cookie: "ks_session=fixture" };
  const report = await originalFetch(`${base}/api/proxy?path=groups/report&limit=10`, { headers });
  assert.equal(report.status, 200);
  assert.equal(await report.text(), "%PDF-fixture");
  assert.equal(report.headers.get("set-cookie"), "ks_session=renewed; HttpOnly");
  assert.equal(report.headers.get("cache-control"), "no-store");
  assert.equal((await originalFetch(`${base}/api/proxy?path=groups/report`, { headers: { ...headers, origin: "https://foreign.example.com" } })).status, 403);
  for (const path of ["../private", "/health", "support/webhook", "internal/maintenance"]) {
    assert.equal((await originalFetch(`${base}/api/proxy?path=${encodeURIComponent(path)}`, { headers })).status, 400);
  }
  assert.equal((await originalFetch(`${base}/api/proxy?path=groups/report`, { method: "POST", headers, body: "x".repeat(65537) })).status, 413);
  assert.equal(upstreamCalls, 1);
});
