import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import pg from "pg";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { exportReport } from "../src/exports.js";
import { hashPassword, checkPassword } from "../src/auth.js";
import type { GroupDetail, User } from "@kinsplit/shared";
import ExcelJS from "exceljs";

test("passwords use salted derivation and validate correctly", async () => {
  const a = await hashPassword("a-long-test-password");
  const b = await hashPassword("a-long-test-password");
  assert.notEqual(a, b);
  assert.ok(await checkPassword("a-long-test-password", a));
  assert.equal(await checkPassword("incorrect-password", a), false);
});
test("production rejects insecure transport configuration", () => {
  assert.throws(() => loadConfig({
    NODE_ENV: "production", DATABASE_URL: "postgresql://localhost/unused", WEB_ORIGIN: "http://localhost:5173",
    PUBLIC_WEB_URL: "http://localhost:5173", SMTP_HOST: "localhost", SMTP_PORT: "1025", MAIL_FROM: "test@example.com"
  }));
});
test("PostgreSQL API: authentication, family ledger, invitations, permissions and reports", async t => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const admin = new pg.Pool({ connectionString: config.DATABASE_URL, ssl: config.DATABASE_TLS ? { rejectUnauthorized: true } : false });
  const schema = `test_${randomBytes(10).toString("hex")}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const db = new pg.Pool({
    connectionString: config.DATABASE_URL, ssl: config.DATABASE_TLS ? { rejectUnauthorized: true } : false,
    options: `-c search_path=${schema}`, max: 5
  });
  const mail: { to: string; text: string }[] = [];
  const app = await buildApp(config, db, async (to, _subject, text) => { mail.push({ to, text }); });
  t.after(async () => { await app.close(); await db.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end(); });
  await db.query(await readFile(new URL("../src/schema.sql", import.meta.url), "utf8"));
  const origin = config.WEB_ORIGIN;
  const send = (method: "GET" | "POST" | "PATCH", url: string, token?: string, payload?: unknown) => app.inject({
    method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), origin },
    ...(payload !== undefined ? { payload: JSON.stringify(payload), headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), origin, "content-type": "application/json" } } : {})
  });
  let addressIndex = 0;
  async function account(name: string) {
    const email = `${name.toLowerCase()}@example.com`;
    // Distinct IPv4s model distinct users so IP throttling remains enabled in these tests.
    const ip = `127.0.0.${++addressIndex + 1}`;
    const register = await app.inject({ method: "POST", url: "/auth/register", remoteAddress: ip,
      payload: { email, password: "This-is-a-test-password-42", displayName: name }, headers: { origin } });
    assert.equal(register.statusCode, 202, register.body);
    const token = [...mail].reverse().find(m => m.to === email)?.text.match(/verify=([A-Za-z0-9_-]+)/)?.[1];
    assert.ok(token);
    const verify = await app.inject({ method: "POST", url: "/auth/verify", remoteAddress: ip, payload: { token }, headers: { origin } });
    assert.equal(verify.statusCode, 200, verify.body);
    const login = await app.inject({ method: "POST", url: "/auth/login", remoteAddress: ip,
      payload: { email, password: "This-is-a-test-password-42", client: "mobile" }, headers: { origin } });
    assert.equal(login.statusCode, 200, login.body);
    return { ...login.json<{ user: User; token: string }>(), email, cookie: String(login.headers["set-cookie"]).split(";")[0] };
  }
  await t.test("protected endpoints require authentication and set security headers", async () => {
    const response = await send("GET", "/groups");
    assert.equal(response.statusCode, 401);
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.headers["x-frame-options"], "SAMEORIGIN");
    assert.ok(response.headers["content-security-policy"]);
    assert.equal(response.headers["cache-control"], "no-store");
  });
  const san = await account("San"), b = await account("B"), c = await account("C"), d = await account("D");
  let groupId = "", sanId = "", bId = "", cId = "", dId = "", cInvite = "";
  const expenseId = randomUUID();
  await t.test("creator creates trip and families, with owner-only invitation controls", async () => {
    const created = await send("POST", "/groups", san.token, { name: "Bali Trip 2026", familySize: 4, budget: 10_000_000 });
    assert.equal(created.statusCode, 200, created.body); groupId = created.json<{ id: string }>().id;
    const detail = await send("GET", `/groups/${groupId}`, san.token);
    sanId = detail.json<GroupDetail>().members[0].id;
    const familyB = await send("POST", `/groups/${groupId}/members`, san.token, { displayName: "Family B", familySize: 2, email: b.email, sendInvite: true });
    assert.equal(familyB.statusCode, 200, familyB.body); bId = familyB.json<{ id: string }>().id;
    const familyC = await send("POST", `/groups/${groupId}/members`, san.token, { displayName: "Family C", familySize: 5, phone: "+919876543210" });
    assert.equal(familyC.statusCode, 200, familyC.body); cId = familyC.json<{ id: string }>().id;
    cInvite = new URL(familyC.json<{ url: string }>().url).searchParams.get("invite")!;
    const familyD = await send("POST", `/groups/${groupId}/members`, san.token, { displayName: "Family D", familySize: 1, email: d.email });
    dId = familyD.json<{ id: string }>().id;
    assert.equal((await send("POST", `/groups/${groupId}/invites`, b.token, {})).statusCode, 403);
    assert.ok(mail.some(m => m.to === b.email && m.text.includes("Bali Trip")));
  });
  const expenseBody = () => ({
    id: expenseId, kind: "expense", description: "Flights", amount: 1_000_000, category: "Travel", occurredOn: "2026-10-26",
    paid: [{ memberId: sanId, amount: 1_000_000 }],
    split: { mode: "weighted", parts: [{ memberId: sanId, value: 4 }, { memberId: bId, value: 2 }, { memberId: cId, value: 3 }] }
  });
  await t.test("4:2:3 override and INR 200,000 advance remain separately accounted", async () => {
    const recorded = await send("POST", `/groups/${groupId}/entries`, san.token, expenseBody());
    assert.equal(recorded.statusCode, 200, recorded.body);
    const advance = await send("POST", `/groups/${groupId}/entries`, san.token, {
      id: randomUUID(), kind: "advance", description: "B advance", amount: 20_000_000, fromId: bId, toId: sanId, occurredOn: "2026-10-25"
    });
    assert.equal(advance.statusCode, 200, advance.body);
    const detail = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    assert.equal(detail.ledger.totalExpenses, 1_000_000);
    assert.equal(detail.ledger.advances, 20_000_000);
    assert.deepEqual(detail.entries.find(e => e.id === expenseId)?.shares.map(p => p.amount), [444445, 222222, 333333]);
    assert.equal(detail.ledger.balances.find(m => m.memberId === bId)?.net, 19_777_778);
    assert.equal(detail.ledger.balances.find(m => m.memberId === dId)?.net, 0);
  });
  await t.test("idempotent retries cannot duplicate or replace an expense", async () => {
    assert.equal((await send("POST", `/groups/${groupId}/entries`, san.token, expenseBody())).statusCode, 200);
    assert.equal((await send("POST", `/groups/${groupId}/entries`, san.token, { ...expenseBody(), description: "Changed" })).statusCode, 409);
    const detail = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    assert.equal(detail.entries.filter(e => e.id === expenseId).length, 1);
  });
  await t.test("email invitation preserves the family's recorded advance", async () => {
    const pending = await send("GET", "/invitations", b.token);
    const invitation = pending.json<{ invitations: { id: string }[] }>().invitations[0];
    assert.ok(invitation);
    const joined = await send("POST", `/invitations/${invitation.id}/accept`, b.token, {});
    assert.equal(joined.statusCode, 200, joined.body);
    const detail = (await send("GET", `/groups/${groupId}`, b.token)).json<GroupDetail>();
    assert.equal(detail.members.find(m => m.id === bId)?.userId, b.user.id);
    assert.equal(detail.ledger.advances, 20_000_000);
    assert.equal((await send("POST", `/groups/${groupId}/invites`, b.token, {})).statusCode, 403);
    assert.equal((await send("PATCH", `/groups/${groupId}/members/${sanId}`, b.token, { status: "removed" })).statusCode, 403);
  });
  await t.test("unverified phone and reusable link cannot grant access to existing records", async () => {
    const request = await send("POST", "/invites/accept", c.token, { token: cInvite });
    assert.equal(request.statusCode, 200, request.body);
    assert.equal(request.json<{ groupId: string | null }>().groupId, null);
    assert.equal((await send("GET", `/groups/${groupId}`, c.token)).statusCode, 403);
    const before = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    const joinReq = before.requests.find(r => r.userId === c.user.id)!;
    const approved = await send("POST", `/groups/${groupId}/requests/${joinReq.id}`, san.token, { approve: true, familySize: 5 });
    assert.equal(approved.statusCode, 200, approved.body);
    const after = (await send("GET", `/groups/${groupId}`, c.token)).json<GroupDetail>();
    assert.equal(after.members.find(m => m.id === cId)?.userId, c.user.id);
    assert.equal(after.entries.find(e => e.id === expenseId)?.shares.find(p => p.memberId === cId)?.amount, 333333);
  });
  await t.test("future family-size changes do not rewrite saved splits", async () => {
    assert.equal((await send("PATCH", `/groups/${groupId}/members/${cId}`, san.token, { familySize: 3 })).statusCode, 200);
    const after = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    assert.equal(after.members.find(m => m.id === cId)?.familySize, 3);
    assert.equal(after.entries.find(e => e.id === expenseId)?.shares.find(p => p.memberId === cId)?.amount, 333333);
  });
  await t.test("only recipients confirm transfers and pending transfers do not affect totals", async () => {
    const id = randomUUID();
    const recorded = await send("POST", `/groups/${groupId}/entries`, san.token, {
      id, kind: "settlement", description: "Send to C", amount: 10000, fromId: sanId, toId: cId, occurredOn: "2026-10-26"
    });
    assert.equal(recorded.statusCode, 200, recorded.body);
    let detail = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    assert.equal(detail.ledger.pendingTransfers, 10000);
    assert.equal((await send("POST", `/groups/${groupId}/entries/${id}/confirm`, san.token, {})).statusCode, 403);
    assert.equal((await send("POST", `/groups/${groupId}/entries/${id}/confirm`, c.token, {})).statusCode, 200);
    detail = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    assert.equal(detail.ledger.pendingTransfers, 0);
    assert.equal(detail.ledger.totalExpenses, 1_000_000);
  });
  await t.test("partial refunds conserve original allocations and reject over-refunds", async () => {
    for (const amount of [1, 2, 399997]) {
      const response = await send("POST", `/groups/${groupId}/entries`, c.token, { id: randomUUID(), kind: "refund", originalId: expenseId, description: "Ticket refund", amount, occurredOn: "2026-10-26" });
      assert.equal(response.statusCode, 200, response.body);
    }
    const excess = await send("POST", `/groups/${groupId}/entries`, san.token, { id: randomUUID(), kind: "refund", originalId: expenseId, description: "Too much", amount: 600001, occurredOn: "2026-10-26" });
    assert.equal(excess.statusCode, 400, excess.body);
    const detail = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    assert.equal(detail.ledger.totalExpenses, 600000);
    assert.equal(detail.ledger.refunds, 400000);
    assert.equal((await send("POST", `/groups/${groupId}/entries/${expenseId}/void`, san.token, { reason: "Mistake" })).statusCode, 409);
  });
  await t.test("multiple payers, equal, percentage and exact splits are persisted", async () => {
    for (const [mode, values] of [["equal", [1, 1]], ["percentage", [2500, 7500]], ["exact", [25, 75]]] as const) {
      const result = await send("POST", `/groups/${groupId}/entries`, b.token, {
        id: randomUUID(), kind: "expense", description: mode, amount: 100, occurredOn: "2026-10-26", category: "Food",
        paid: [{ memberId: bId, amount: 40 }, { memberId: cId, amount: 60 }],
        split: { mode, parts: [{ memberId: bId, value: values[0] }, { memberId: cId, value: values[1] }] }
      });
      assert.equal(result.statusCode, 200, result.body);
    }
  });
  await t.test("input fuzz rejects malicious and malformed payloads without changing the ledger", async () => {
    for (const amount of [-1, 0, 1.25, 1e20, "1; DROP TABLE groups;--", null, {}]) {
      const result = await send("POST", `/groups/${groupId}/entries`, san.token, { ...expenseBody(), id: randomUUID(), amount });
      assert.equal(result.statusCode, 400, result.body);
    }
    const invalid = await send("POST", `/groups/${groupId}/entries`, san.token, {
      ...expenseBody(), id: randomUUID(), split: { mode: "weighted", parts: [{ memberId: dId, value: 0 }] }
    });
    assert.equal(invalid.statusCode, 400);
    const sql = await send("GET", "/groups/' OR 1=1--", san.token);
    assert.equal(sql.statusCode, 400);
    const count = await db.query("SELECT count(*)::int AS count FROM groups");
    assert.equal(count.rows[0].count, 1);
  });
  await t.test("Excel, PDF and Word reports include net expenses, advances and breakdowns", async () => {
    for (const [format, signature] of [["xlsx", "PK"], ["pdf", "%PDF"], ["docx", "PK"]] as const) {
      const response = await send("GET", `/groups/${groupId}/export/${format}`, san.token);
      assert.equal(response.statusCode, 200, response.body.slice(0, 200));
      assert.equal(response.rawPayload.subarray(0, signature.length).toString(), signature);
      assert.ok(response.headers["content-disposition"]?.includes(`.${format}`));
    }
    const detail = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    const report = await exportReport(detail, "xlsx");
    const book = new ExcelJS.Workbook();
    await book.xlsx.read(Readable.from(report.data));
    const text = JSON.stringify(book.getWorksheet("Trip ledger")?.getSheetValues());
    assert.match(text, /Net trip expenses \(advances excluded\)/);
    assert.match(text, /INR 200000\.00/);
    assert.match(text, /Allocated share/);
  });
  await t.test("cookie writes reject missing or foreign origins", async () => {
    const missing = await app.inject({ method: "POST", url: "/groups", headers: { cookie: san.cookie }, payload: { name: "CSRF", familySize: 1 } });
    assert.equal(missing.statusCode, 403);
    const foreign = await app.inject({ method: "POST", url: "/groups", headers: { cookie: san.cookie, origin: "https://attacker.invalid" }, payload: { name: "CSRF", familySize: 1 } });
    assert.equal(foreign.statusCode, 403);
    const valid = await app.inject({ method: "GET", url: "/me", headers: { cookie: san.cookie } });
    assert.equal(valid.statusCode, 200);
  });
  await t.test("removal revokes access but preserves outstanding balances and history", async () => {
    const before = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    const removed = await send("PATCH", `/groups/${groupId}/members/${bId}`, san.token, { status: "removed" });
    assert.equal(removed.statusCode, 200, removed.body);
    assert.equal((await send("GET", `/groups/${groupId}`, b.token)).statusCode, 403);
    const after = (await send("GET", `/groups/${groupId}`, san.token)).json<GroupDetail>();
    assert.deepEqual(after.ledger, before.ledger);
    assert.ok(after.audit.some(a => a.action === "member.updated"));
    assert.equal((await send("PATCH", `/groups/${groupId}/members/${sanId}`, san.token, { status: "removed" })).statusCode, 400);
  });
  await t.test("archival blocks writes; creator can reopen", async () => {
    assert.equal((await send("PATCH", `/groups/${groupId}`, san.token, { archived: true })).statusCode, 200);
    assert.equal((await send("POST", `/groups/${groupId}/entries`, san.token, { ...expenseBody(), id: randomUUID() })).statusCode, 409);
    assert.equal((await send("GET", `/groups/${groupId}`, c.token)).statusCode, 200);
    assert.equal((await send("PATCH", `/groups/${groupId}`, c.token, { archived: false })).statusCode, 403);
    assert.equal((await send("PATCH", `/groups/${groupId}`, san.token, { archived: false })).statusCode, 200);
  });
  await t.test("group lists are paginated with bounded, validated selectors", async () => {
    const created = await send("POST", "/groups", san.token, { name: "Second trip", familySize: 1 });
    assert.equal(created.statusCode, 200, created.body);
    const first = (await send("GET", "/groups?limit=1", san.token)).json<{ groups: { id: string }[]; nextOffset: number | null }>();
    assert.equal(first.groups.length, 1);
    assert.equal(first.nextOffset, 1);
    const second = (await send("GET", "/groups?limit=1&offset=1", san.token)).json<{ groups: { id: string }[]; nextOffset: number | null }>();
    assert.equal(second.groups.length, 1);
    assert.equal(second.nextOffset, null);
    assert.notEqual(first.groups[0].id, second.groups[0].id);
    assert.equal((await send("GET", "/groups?limit=101", san.token)).statusCode, 400);
    assert.equal((await send("GET", "/groups?offset=-1", san.token)).statusCode, 400);
  });
  await t.test("password reset invalidates all previous sessions and cannot be replayed", async () => {
    const response = await app.inject({ method: "POST", url: "/auth/forgot", remoteAddress: "127.0.0.99", payload: { email: san.email } });
    assert.equal(response.statusCode, 200, response.body);
    const token = [...mail].reverse().find(m => m.to === san.email)?.text.match(/reset=([A-Za-z0-9_-]+)/)?.[1];
    const reset = await app.inject({ method: "POST", url: "/auth/reset", remoteAddress: "127.0.0.99", payload: { token, password: "Another-new-test-password-42" } });
    assert.equal(reset.statusCode, 200, reset.body);
    assert.equal((await send("GET", "/me", san.token)).statusCode, 401);
    const replay = await app.inject({ method: "POST", url: "/auth/reset", remoteAddress: "127.0.0.99", payload: { token, password: "Another-new-test-password-42" } });
    assert.equal(replay.statusCode, 400);
  });
});
