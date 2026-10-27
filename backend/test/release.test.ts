import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { hashPassword, hashToken, newToken } from "../src/auth.js";
import { signatureValid, type ProviderPayment, type PaymentProvider } from "../src/payments.js";
import { rateLimitIdentity } from "../src/proxy.js";
import type { GroupDetail } from "@kinsplit/shared";

test("proxy authentication and payment signatures fail closed", () => {
  const secret = randomBytes(32).toString("hex");
  const stamp = String(Date.now()), ip = "192.0.2.15";
  const signature = createHmac("sha256", secret).update(`${stamp}:${ip}`).digest("hex");
  const config = loadConfig({ ...process.env, NODE_ENV: "test", PROXY_SHARED_SECRET: secret });
  const request = { ip: "127.0.0.1", headers: { "x-ks-client-ip": ip, "x-ks-timestamp": stamp, "x-ks-signature": signature } };
  assert.equal(rateLimitIdentity(request, config), ip);
  assert.equal(rateLimitIdentity({ ...request, headers: { ...request.headers, "x-ks-signature": "0".repeat(64) } }, config), "127.0.0.1");
  assert.equal(signatureValid("changed", signature, secret), false);
  assert.equal(signatureValid("payload", "invalid", secret), false);
});

test("release API: verified provider fixtures and irreversible account deletion", async t => {
  const config = loadConfig({
    ...process.env, NODE_ENV: "test", SUPPORT_ENABLED: "true",
    RAZORPAY_KEY_ID: "rzp_test_fixture", RAZORPAY_KEY_SECRET: randomBytes(32).toString("hex"),
    RAZORPAY_WEBHOOK_SECRET: randomBytes(32).toString("hex")
  });
  const schema = `release_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString: config.DATABASE_URL });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const db = new pg.Pool({ connectionString: config.DATABASE_URL, options: `-c search_path=${schema}` });
  await db.query(await readFile(new URL("../src/schema.sql", import.meta.url), "utf8"));
  const mails: { to: string; text: string }[] = [];
  const payments = new Map<string, ProviderPayment>();
  let orderCalls = 0, orderAmount = 0;
  const provider: PaymentProvider = {
    async createOrder(amount) {
      orderCalls++; orderAmount = amount;
      return { id: `order_fixture${orderCalls}`, amount, currency: "INR" };
    },
    async getPayment(id) {
      const payment = payments.get(id);
      if (!payment) throw new Error("Missing test fixture.");
      return payment;
    }
  };
  const app = await buildApp(config, db, async (to, _subject, text) => { mails.push({ to, text }); }, provider);
  t.after(async () => { await app.close(); await db.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end(); });
  let userCounter = 1;
  async function account(name: string) {
    const id = randomUUID(), token = newToken(), email = `${name}@example.com`;
    await db.query("INSERT INTO users(id,email,username,display_name,password_hash,verified) VALUES($1,$2,$3,$3,$4,true)", [id, email, name, await hashPassword("Test-password-for-release-42")]);
    await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 day')", [hashToken(token), id]);
    return { id, token, email, ip: `127.0.1.${userCounter++}` };
  }
  const creator = await account("creator"), member = await account("member"), outsider = await account("outsider");
  const request = (url: string, method: "GET" | "POST" | "PATCH" = "GET", payload?: unknown, user = creator) => app.inject({
    method, url, remoteAddress: user.ip, headers: { authorization: `Bearer ${user.token}`, origin: config.WEB_ORIGIN, "content-type": "application/json" },
    ...(payload !== undefined ? { payload: JSON.stringify(payload) } : {})
  });
  let groupId = "", soloId = "", creatorMember = "", otherMember = "";
  let providerOrder = "", paidId = "";
  await t.test("support orders are server-priced, INR-only and idempotent", async () => {
    const id = randomUUID();
    const first = await request("/support/orders", "POST", { id, amount: 50000 });
    assert.equal(first.statusCode, 200, first.body);
    providerOrder = first.json<{ id: string }>().id;
    const retry = await request("/support/orders", "POST", { id, amount: 50000 });
    assert.equal(retry.statusCode, 200, retry.body);
    assert.equal(orderCalls, 1); assert.equal(orderAmount, 50000);
    assert.equal((await request("/support/orders", "POST", { id, amount: 60000 })).statusCode, 409);
    assert.equal((await request("/support/orders", "POST", { id: randomUUID(), amount: 99 })).statusCode, 400);
    assert.equal((await request("/support/orders", "POST", { id, amount: 50000 }, outsider)).statusCode, 409);
  });
  await t.test("browser signature alone cannot claim a captured payment", async () => {
    paidId = "pay_fixture1";
    payments.set(paidId, { id: paidId, order_id: providerOrder, amount: 50000, currency: "INR", status: "authorized" });
    const signature = createHmac("sha256", config.RAZORPAY_KEY_SECRET).update(`${providerOrder}|${paidId}`).digest("hex");
    const input = { razorpay_order_id: providerOrder, razorpay_payment_id: paidId, razorpay_signature: signature };
    assert.equal((await request("/support/verify", "POST", { ...input, razorpay_signature: "0".repeat(64) })).statusCode, 400);
    assert.equal((await request("/support/verify", "POST", input, outsider)).statusCode, 404);
    const authorized = await request("/support/verify", "POST", input);
    assert.equal(authorized.statusCode, 200, authorized.body);
    assert.equal(authorized.json<{ status: string }>().status, "authorized");
    payments.get(paidId)!.status = "captured";
    const captured = await request("/support/verify", "POST", input);
    assert.equal(captured.json<{ status: string }>().status, "paid");
    payments.get(paidId)!.amount = 60000;
    assert.equal((await request("/support/verify", "POST", input)).statusCode, 400);
    payments.get(paidId)!.amount = 50000;
  });
  await t.test("webhooks require exact raw signatures and cannot downgrade captured orders", async () => {
    const payload = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payments.get(paidId) } } });
    const signature = createHmac("sha256", config.RAZORPAY_WEBHOOK_SECRET).update(payload).digest("hex");
    const webhook = (body: string, sig: string) => app.inject({ method: "POST", url: "/support/webhook", headers: { "content-type": "application/json", "x-razorpay-signature": sig }, payload: body });
    assert.equal((await webhook(payload, "0".repeat(64))).statusCode, 400);
    assert.equal((await webhook(payload + " ", signature)).statusCode, 400);
    assert.equal((await webhook(payload, signature)).statusCode, 200);
    assert.equal((await webhook(payload, signature)).statusCode, 200);
    payments.get(paidId)!.status = "authorized";
    assert.equal((await webhook(payload, signature)).statusCode, 200);
    const stored = await db.query("SELECT status FROM support_orders WHERE provider_order_id=$1", [providerOrder]);
    assert.equal(stored.rows[0].status, "paid");
  });
  await t.test("prepare a shared trip and a solo trip for deletion checks", async () => {
    groupId = (await request("/groups", "POST", { name: "Creator identifiable trip", familySize: 4 })).json<{ id: string }>().id;
    soloId = (await request("/groups", "POST", { name: "Private solo trip", familySize: 1 })).json<{ id: string }>().id;
    const family = await request(`/groups/${groupId}/members`, "POST", { displayName: "Second family", familySize: 2, email: member.email });
    assert.equal(family.statusCode, 200, family.body);
    otherMember = family.json<{ id: string }>().id;
    const pending = await request("/invitations", "GET", undefined, member);
    const invitation = pending.json<{ invitations: { id: string }[] }>().invitations[0];
    assert.equal((await request(`/invitations/${invitation.id}/accept`, "POST", {}, member)).statusCode, 200);
    const detail = (await request(`/groups/${groupId}`)).json<GroupDetail>();
    creatorMember = detail.members.find(m => m.userId === creator.id)!.id;
    const result = await request(`/groups/${groupId}/entries`, "POST", {
      id: randomUUID(), kind: "expense", description: "Personal authored description", amount: 10000, category: "Travel", occurredOn: "2026-10-27",
      paid: [{ memberId: creatorMember, amount: 10000 }],
      split: { mode: "weighted", parts: [{ memberId: creatorMember, value: 4 }, { memberId: otherMember, value: 2 }] }
    });
    assert.equal(result.statusCode, 200, result.body);
  });
  await t.test("deletion requires explicit confirmation and a valid current password", async () => {
    assert.equal((await request("/account/delete", "POST", { password: "Test-password-for-release-42", confirmation: "no" })).statusCode, 400);
    assert.equal((await request("/account/delete", "POST", { password: "Incorrect-password-42", confirmation: "DELETE" })).statusCode, 401);
    assert.equal((await request("/me")).statusCode, 200);
  });
  await t.test("creator deletion erases identity and solo trips without changing shared balances", async () => {
    const before = (await request(`/groups/${groupId}`)).json<GroupDetail>();
    const deleted = await request("/account/delete", "POST", { password: "Test-password-for-release-42", confirmation: "DELETE" });
    assert.equal(deleted.statusCode, 200, deleted.body);
    assert.equal((await request("/me")).statusCode, 401);
    const solo = await db.query("SELECT id FROM groups WHERE id=$1", [soloId]);
    assert.equal(solo.rowCount, 0);
    const after = (await request(`/groups/${groupId}`, "GET", undefined, member)).json<GroupDetail>();
    assert.deepEqual(after.ledger, before.ledger);
    assert.equal(after.group.archived, true);
    assert.equal(after.group.name, "Archived shared trip");
    const redacted = after.members.find(m => m.id === creatorMember)!;
    assert.equal(redacted.displayName, "Deleted member");
    assert.equal(redacted.email, null);
    assert.equal(after.entries[0].description, "Description removed");
    assert.ok(after.audit.every(a => Object.keys(a.detail).length === 0));
    const identity = (await db.query("SELECT * FROM users WHERE id=$1", [creator.id])).rows[0];
    assert.equal(identity.password_hash, ""); assert.equal(identity.phone, null); assert.equal(identity.verified, false);
    assert.notEqual(identity.email, creator.email);
    assert.equal((await db.query("SELECT count(*)::int AS count FROM sessions WHERE user_id=$1", [creator.id])).rows[0].count, 0);
    assert.equal((await db.query("SELECT user_id FROM support_orders WHERE provider_order_id=$1", [providerOrder])).rows[0].user_id, null);
    assert.equal((await request(`/groups/${groupId}`, "PATCH", { archived: false }, member)).statusCode, 403);
    assert.equal((await request(`/groups/${groupId}/entries`, "POST", {
      id: randomUUID(), kind: "advance", description: "Blocked", amount: 100, fromId: otherMember, toId: creatorMember, occurredOn: "2026-10-27"
    }, member)).statusCode, 409);
  });
  await t.test("public deletion email preserves generic responses and requires a one-use confirmation", async () => {
    const known = await request("/account/delete/request", "POST", { email: outsider.email }, outsider);
    const unknown = await request("/account/delete/request", "POST", { email: "missing@example.com" }, outsider);
    assert.equal(known.statusCode, 200); assert.equal(known.body, unknown.body);
    assert.equal((await request("/me", "GET", undefined, outsider)).statusCode, 200);
    const revoked = mails.find(m => m.to === outsider.email)!.text.match(/#delete=([A-Za-z0-9_-]+)/)![1];
    await request("/account/delete/request", "POST", { email: outsider.email }, outsider);
    assert.equal((await request("/account/delete/confirm", "POST", { token: revoked, confirmation: "DELETE" }, outsider)).statusCode, 400);
    const token = mails.filter(m => m.to === outsider.email).at(-1)!.text.match(/#delete=([A-Za-z0-9_-]+)/)![1];
    const first = await request("/account/delete/confirm", "POST", { token, confirmation: "DELETE" }, outsider);
    assert.equal(first.statusCode, 200, first.body);
    assert.equal((await request("/me", "GET", undefined, outsider)).statusCode, 401);
    assert.equal((await request("/account/delete/confirm", "POST", { token, confirmation: "DELETE" }, outsider)).statusCode, 400);
  });
});
