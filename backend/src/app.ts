import { randomUUID, randomBytes } from "node:crypto";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import {
  allocate, calculateLedger, emailSchema, idSchema, moneySchema, nameSchema,
  passwordSchema, phoneSchema, splitExpense, splitInputSchema,
  type Audit, type Entry, type Group, type GroupDetail, type JoinRequest, type Member, type User
} from "@kinsplit/shared";
import { authGuard, checkPassword, createMailer, hashPassword, hashToken, HttpError, newToken, sessionCookie, userSelect } from "./auth.js";
import { one, transaction, type Connection, type Database } from "./db.js";
import type { Config } from "./config.js";
import { exportReport } from "./exports.js";
import { accountRoutes } from "./account.js";
import { paymentRoutes, type PaymentProvider } from "./payments.js";
import { rateLimitIdentity } from "./proxy.js";
import { databaseRateLimitStore } from "./rate-limit.js";
import { maintain } from "./maintenance.js";
import { timingSafeEqual } from "node:crypto";

const groupColumns = 'id,name,owner_id AS "ownerId",budget::float8 AS budget,archived,created_at::text AS "createdAt"';
const memberColumns = 'id,user_id AS "userId",display_name AS "displayName",email,phone,family_size AS "familySize",status';
const paramsSchema = z.object({ groupId: idSchema });
const categorySchema = z.enum(["Travel", "Stay", "Food", "Activities", "Shopping", "Other"]);
const expenseSchema = z.object({
  id: idSchema, kind: z.literal("expense"), description: nameSchema,
  amount: moneySchema, category: categorySchema, occurredOn: z.iso.date(),
  paid: z.array(z.object({ memberId: idSchema, amount: moneySchema })).min(1).max(100),
  split: splitInputSchema
});
const transferSchema = z.object({
  id: idSchema, kind: z.enum(["advance", "settlement"]), description: nameSchema,
  amount: moneySchema, fromId: idSchema, toId: idSchema, occurredOn: z.iso.date()
});
const refundSchema = z.object({
  id: idSchema, kind: z.literal("refund"), originalId: idSchema,
  description: nameSchema, amount: moneySchema, occurredOn: z.iso.date()
});
const entrySchema = z.discriminatedUnion("kind", [expenseSchema, transferSchema, refundSchema]);
const groupId = (params: unknown) => paramsSchema.parse(params).groupId;
const entryParams = z.object({ groupId: idSchema, entryId: idSchema });
const memberParams = z.object({ groupId: idSchema, memberId: idSchema });
type SendMail = (to: string, subject: string, text: string) => Promise<void>;

export async function access(db: Connection, id: string, userId: string, ownerOnly = false, lock = false): Promise<Group> {
  const group = await one<Group>(db, `SELECT ${groupColumns} FROM groups WHERE id=$1 ${lock ? "FOR UPDATE" : ""}`, [id]);
  if (!group) throw new HttpError(404, "Group not found.");
  const live = await one(db, "SELECT id FROM users WHERE id=$1 AND verified=true AND deleted_at IS NULL", [userId]);
  if (!live) throw new HttpError(401, "Your account is no longer active.");
  const member = await one<Member>(db, `SELECT ${memberColumns} FROM members WHERE group_id=$1 AND user_id=$2 AND status='active'`, [id, userId]);
  if (!member) throw new HttpError(403, "You do not have access to this group.");
  if (ownerOnly && group.ownerId !== userId) throw new HttpError(403, "Only the group creator can do this.");
  return group;
}
const requireOpen = (group: Group) => { if (group.archived) throw new HttpError(409, "Reopen this trip before changing its records."); };
async function audit(db: Connection, groupId: string, actorId: string, action: string, detail: Record<string, unknown>) {
  await db.query("INSERT INTO audit(id,group_id,actor_id,action,detail) VALUES($1,$2,$3,$4,$5)", [randomUUID(), groupId, actorId, action, JSON.stringify(detail)]);
}
export async function getDetail(db: Connection, group: Group): Promise<GroupDetail> {
  const members = (await db.query<Member>(`SELECT ${memberColumns} FROM members WHERE group_id=$1 ORDER BY id`, [group.id])).rows;
  const entries = (await db.query<{ data: Entry }>("SELECT data FROM entries WHERE group_id=$1 ORDER BY created_at,id", [group.id])).rows.map(row => row.data);
  const requests = (await db.query<JoinRequest>(`SELECT r.id,r.user_id AS "userId",u.display_name AS "displayName",u.email
    FROM join_requests r JOIN users u ON u.id=r.user_id WHERE r.group_id=$1 ORDER BY r.id`, [group.id])).rows;
  const history = (await db.query<Audit>(`SELECT a.id,a.action,u.display_name AS "actorName",a.created_at::text AS "createdAt",a.detail
    FROM audit a JOIN users u ON u.id=a.actor_id WHERE a.group_id=$1 ORDER BY a.created_at,a.id`, [group.id])).rows;
  return { group, members, entries, requests, audit: history, ledger: calculateLedger(members, entries) };
}

export async function buildApp(config: Config, db: Database, sendMail: SendMail = createMailer(config), paymentProvider?: PaymentProvider) {
  const app = Fastify({
    logger: config.NODE_ENV !== "test" ? {
      redact: ["req.headers.authorization", "req.headers.cookie", "res.headers.set-cookie"],
      serializers: { req: req => ({ method: req.method, url: req.url?.split("?")[0], hostname: req.hostname }) }
    } : false,
    bodyLimit: 64 * 1024, trustProxy: false
  });
  await app.register(helmet);
  await app.register(cors, { origin: config.WEB_ORIGIN, credentials: true, allowedHeaders: ["Content-Type", "Authorization"] });
  await app.register(rateLimit, { max: 120, timeWindow: "1 minute", store: databaseRateLimitStore(db), skipOnError: false, keyGenerator: request => rateLimitIdentity(request, config) });
  app.addHook("onRequest", async request => {
    const origin = request.headers.origin;
    if (origin && origin !== config.WEB_ORIGIN && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      throw new HttpError(403, "Untrusted browser origin.");
    }
  });
  app.addHook("onSend", async (_request, reply) => {
    reply.header("cache-control", "no-store").header("permissions-policy", "camera=(), microphone=(), geolocation=()");
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ message: error.issues.map(i => `${i.path.join(".") || "Input"}: ${i.message}`).join("; ") });
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ message: error.message });
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return reply.code(409).send({ message: "This record already exists. Refresh and try again." });
    }
    if (typeof error === "object" && error !== null && "statusCode" in error && typeof error.statusCode === "number" && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ message: error.statusCode === 429 ? "Too many requests. Please wait and try again." : "Invalid request." });
    }
    // SECURITY_NOTE: operational logs exclude request bodies, credentials, connection strings and error stacks.
    const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" && /^[A-Z0-9_]{1,20}$/.test(error.code) ? error.code : undefined;
    request.log.error({ event: "request_failed", requestId: request.id, code }, "Request failed; inspect provider health and database availability.");
    return reply.code(503).send({ message: "The service could not complete this request. Please try again.", requestId: request.id });
  });
  const auth = authGuard(db, config);
  accountRoutes(app, db, config, sendMail);
  await paymentRoutes(app, db, config, paymentProvider);
  const authLimit = { rateLimit: { max: 8, timeWindow: "15 minutes" } };
  app.get("/health", async () => { await db.query("SELECT 1"); return { status: "ok" }; });
  app.get("/internal/maintenance", async (request, reply) => {
    const expected = Buffer.from(`Bearer ${config.CRON_SECRET}`), actual = Buffer.from(request.headers.authorization ?? "");
    if (config.CRON_SECRET.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new HttpError(401, "Scheduled cleanup authorization required.");
    }
    await maintain(db);
    request.log.info({ event: "maintenance_completed" }, "Expired-record cleanup completed.");
    return reply.send({ status: "ok" });
  });
  app.get("/config", async () => ({
    supportEnabled: config.SUPPORT_ENABLED, playStoreUrl: config.PLAY_STORE_URL || null,
    backupRetentionDays: config.BACKUP_RETENTION_DAYS, logRetentionDays: config.LOG_RETENTION_DAYS, dataRegion: config.DATA_REGION
  }));

  app.post("/auth/register", { config: authLimit }, async (request, reply) => {
    const input = z.object({
      email: emailSchema, password: passwordSchema, displayName: nameSchema,
      username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,30}$/).optional(),
      phone: phoneSchema.optional()
    }).parse(request.body);
    reply.code(202);
    const token = newToken();
    const passwordHash = await hashPassword(input.password);
    const username = input.username ?? `traveler_${randomBytes(8).toString("hex")}`;
    await transaction(db, async client => {
      const existing = await one<{ id: string; verified: boolean }>(client, "SELECT id,verified FROM users WHERE email=$1 FOR UPDATE", [input.email]);
      if (existing?.verified) return;
      // An unverified email account cannot reserve someone's identity permanently.
      let userId = existing?.id;
      if (userId) {
        await client.query("UPDATE users SET password_hash=$2,display_name=$3,username=$4,phone=$5 WHERE id=$1 AND verified=false",
          [userId, passwordHash, input.displayName, username, input.phone ?? null]);
        await client.query("DELETE FROM challenges WHERE user_id=$1 AND kind='verify'", [userId]);
      } else {
        userId = randomUUID();
        await client.query("INSERT INTO users(id,email,username,display_name,phone,password_hash) VALUES($1,$2,$3,$4,$5,$6)",
          [userId, input.email, username, input.displayName, input.phone ?? null, passwordHash]);
      }
      await client.query("INSERT INTO challenges(token_hash,user_id,kind,expires_at) VALUES($1,$2,'verify',now()+interval '30 minutes')", [hashToken(token), userId]);
      await sendMail(input.email, "Verify your KinSplit email", `Verify your email within 30 minutes:\n${config.PUBLIC_WEB_URL}/?verify=${token}\n\nIf you did not request this, ignore this message.`);
    });
    reply.code(202);
    return { message: "If registration is available, a verification email has been sent. Otherwise sign in or reset your password." };
  });
  app.post("/auth/verify", { config: authLimit }, async request => {
    const { token } = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).parse(request.body);
    await transaction(db, async client => {
      const challenge = await one<{ user_id: string }>(client, "SELECT user_id FROM challenges WHERE token_hash=$1 AND kind='verify' AND expires_at>now()", [hashToken(token)]);
      if (!challenge) throw new HttpError(400, "This verification link is invalid or expired. Register again for a new one.");
      const active = await one(client, "SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL FOR NO KEY UPDATE", [challenge.user_id]);
      if (!active) throw new HttpError(400, "This verification link is invalid or expired. Register again for a new one.");
      const row = await one<{ user_id: string }>(client, "DELETE FROM challenges WHERE token_hash=$1 AND kind='verify' AND expires_at>now() RETURNING user_id", [hashToken(token)]);
      if (!row) throw new HttpError(400, "This verification link is invalid or expired. Register again for a new one.");
      await client.query("UPDATE users SET verified=true WHERE id=$1", [row.user_id]);
    });
    return { message: "Email verified. You can now sign in." };
  });
  // Derive a real dummy hash once so unknown emails also perform password hashing.
  const dummyHash = await hashPassword(newToken());
  app.post("/auth/login", { config: authLimit }, async (request, reply) => {
    const input = z.object({ email: emailSchema, password: passwordSchema, client: z.enum(["web", "mobile"]).default("web") }).parse(request.body);
    const row = await one<User & { password_hash: string; verified: boolean }>(db, `SELECT ${userSelect},password_hash,verified FROM users WHERE email=$1`, [input.email]);
    const valid = await checkPassword(input.password, row?.password_hash ?? dummyHash);
    if (!row || !valid || !row.verified) throw new HttpError(401, "Email or password is incorrect, or email verification is incomplete.");
    const token = newToken();
    await transaction(db, async client => {
      const current = await one<{ password_hash: string }>(client, "SELECT password_hash FROM users WHERE id=$1 AND verified=true AND deleted_at IS NULL FOR SHARE", [row.id]);
      if (!current || current.password_hash !== row.password_hash) throw new HttpError(401, "Your account changed. Please sign in again.");
      await client.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '7 days')", [hashToken(token), row.id]);
    });
    sessionCookie(reply, token, config);
    return { user: { id: row.id, email: row.email, username: row.username, displayName: row.displayName }, ...(input.client === "mobile" ? { token } : {}) };
  });
  app.post("/auth/forgot", { config: authLimit }, async request => {
    const { email } = z.object({ email: emailSchema }).parse(request.body);
    await transaction(db, async client => {
      const user = await one<{ id: string }>(client, "SELECT id FROM users WHERE email=$1 AND verified=true AND deleted_at IS NULL FOR NO KEY UPDATE", [email]);
      if (!user) return;
      const token = newToken();
      await client.query("DELETE FROM challenges WHERE user_id=$1 AND kind='reset'", [user.id]);
      await client.query("INSERT INTO challenges(token_hash,user_id,kind,expires_at) VALUES($1,$2,'reset',now()+interval '30 minutes')", [hashToken(token), user.id]);
      await sendMail(email, "Reset your KinSplit password", `Reset your password within 30 minutes:\n${config.PUBLIC_WEB_URL}/?reset=${token}\n\nIf you did not request this, ignore this email.`);
    });
    return { message: "If a verified account exists, a reset email has been sent." };
  });
  app.post("/auth/reset", { config: authLimit }, async request => {
    const { token, password } = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password: passwordSchema }).parse(request.body);
    const passwordHash = await hashPassword(password);
    await transaction(db, async client => {
      const challenge = await one<{ user_id: string }>(client, "SELECT user_id FROM challenges WHERE token_hash=$1 AND kind='reset' AND expires_at>now()", [hashToken(token)]);
      if (!challenge) throw new HttpError(400, "The password reset link is invalid or expired.");
      const active = await one(client, "SELECT id FROM users WHERE id=$1 AND verified=true AND deleted_at IS NULL FOR NO KEY UPDATE", [challenge.user_id]);
      if (!active) throw new HttpError(400, "The password reset link is invalid or expired.");
      const row = await one<{ user_id: string }>(client, "DELETE FROM challenges WHERE token_hash=$1 AND kind='reset' AND expires_at>now() RETURNING user_id", [hashToken(token)]);
      if (!row) throw new HttpError(400, "The password reset link is invalid or expired.");
      await client.query("UPDATE users SET password_hash=$2 WHERE id=$1", [row.user_id, passwordHash]);
      await client.query("DELETE FROM sessions WHERE user_id=$1", [row.user_id]);
      await client.query("DELETE FROM challenges WHERE user_id=$1 AND kind='reset'", [row.user_id]);
    });
    return { message: "Password reset. Please sign in again." };
  });
  app.get("/me", { preHandler: auth }, async request => request.user);
  app.post("/auth/logout", { preHandler: auth }, async (request, reply) => {
    await db.query("DELETE FROM sessions WHERE token_hash=$1", [request.sessionHash]);
    sessionCookie(reply, "", config, true);
    return { message: "Signed out." };
  });

  app.get("/groups", { preHandler: auth }, async request => {
    const { offset, limit } = z.object({
      offset: z.coerce.number().int().min(0).max(100000).default(0),
      limit: z.coerce.number().int().min(1).max(100).default(50)
    }).parse(request.query);
    const result = await db.query<Group>(`SELECT g.id,g.name,g.owner_id AS "ownerId",g.budget::float8 AS budget,g.archived,
      g.created_at::text AS "createdAt",(SELECT count(*)::int FROM members c WHERE c.group_id=g.id AND c.status!='removed') AS "memberCount"
      FROM groups g JOIN members m ON m.group_id=g.id WHERE m.user_id=$1 AND m.status='active' ORDER BY g.created_at DESC,g.id
      LIMIT $2 OFFSET $3`, [request.user.id, limit + 1, offset]);
    return { groups: result.rows.slice(0, limit), nextOffset: result.rows.length > limit ? offset + limit : null };
  });
  app.post("/groups", { preHandler: auth }, async request => {
    const input = z.object({ name: nameSchema, familySize: z.number().int().min(1).max(1000), budget: moneySchema.nullable().default(null) }).parse(request.body);
    const id = randomUUID();
    await transaction(db, async client => {
      const live = await one(client, "SELECT id FROM users WHERE id=$1 AND verified=true AND deleted_at IS NULL FOR SHARE", [request.user.id]);
      if (!live) throw new HttpError(401, "Your account is no longer active.");
      await client.query("INSERT INTO groups(id,name,owner_id,budget) VALUES($1,$2,$3,$4)", [id, input.name, request.user.id, input.budget]);
      await client.query("INSERT INTO members(id,group_id,user_id,display_name,email,family_size,status) VALUES($1,$2,$3,$4,$5,$6,'active')",
        [randomUUID(), id, request.user.id, request.user.displayName, request.user.email, input.familySize]);
      await audit(client, id, request.user.id, "group.created", input);
    });
    return { id };
  });
  app.get("/groups/:groupId", { preHandler: auth }, async request => transaction(db, async client => {
    const group = await access(client, groupId(request.params), request.user.id, false, true);
    const detail = await getDetail(client, group);
    if (group.ownerId !== request.user.id) detail.requests = [];
    return detail;
  }));
  app.patch("/groups/:groupId", { preHandler: auth }, async request => {
    const input = z.object({ archived: z.boolean() }).parse(request.body);
    await transaction(db, async client => {
      const group = await access(client, groupId(request.params), request.user.id, true, true);
      await client.query("UPDATE groups SET archived=$2 WHERE id=$1", [group.id, input.archived]);
      await audit(client, group.id, request.user.id, input.archived ? "group.archived" : "group.reopened", {});
    });
    return { message: input.archived ? "Trip archived." : "Trip reopened." };
  });
  app.post("/groups/:groupId/members", { preHandler: auth }, async request => {
    const input = z.object({
      displayName: nameSchema, phone: phoneSchema.optional(), email: emailSchema.optional(),
      familySize: z.number().int().min(1).max(1000), sendInvite: z.boolean().default(false)
    }).refine(i => i.phone || i.email, "Provide an email or phone number.")
      .refine(i => !i.sendInvite || i.email, "Automatic invitations require an email; use Share for a phone-only family.").parse(request.body);
    return transaction(db, async client => {
      const group = await access(client, groupId(request.params), request.user.id, true, true); requireOpen(group);
      const count = await one<{ count: number }>(client, "SELECT count(*)::int AS count FROM members WHERE group_id=$1", [group.id]);
      if (count!.count >= 100) throw new HttpError(400, "This trip supports up to 100 families.");
      const duplicate = await one(client, "SELECT id FROM members WHERE group_id=$1 AND status!='removed' AND (($2::text IS NOT NULL AND email=$2) OR ($3::text IS NOT NULL AND phone=$3))", [group.id, input.email ?? null, input.phone ?? null]);
      if (duplicate) throw new HttpError(409, "This family is already in the trip.");
      const id = randomUUID();
      await client.query("INSERT INTO members(id,group_id,display_name,email,phone,family_size,status) VALUES($1,$2,$3,$4,$5,$6,'pending')",
        [id, group.id, input.displayName, input.email ?? null, input.phone ?? null, input.familySize]);
      await audit(client, group.id, request.user.id, "member.added", { memberId: id, familySize: input.familySize });
      const token = newToken();
      await client.query("INSERT INTO invites(id,group_id,member_id,email,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '7 days')",
        [randomUUID(), group.id, id, input.email ?? null, hashToken(token)]);
      const url = `${config.PUBLIC_WEB_URL}/?invite=${token}`;
      if (input.sendInvite && input.email) await sendMail(input.email, "You're invited to a KinSplit trip", `You have been invited to ${group.name}.\nJoin in your browser: ${url}\n${config.PLAY_STORE_URL ? `Android app: ${config.PLAY_STORE_URL}\n` : ""}This invitation expires in 7 days.`);
      return { id, url };
    });
  });
  app.patch("/groups/:groupId/members/:memberId", { preHandler: auth }, async request => {
    const { groupId: id, memberId } = memberParams.parse(request.params);
    const input = z.object({ familySize: z.number().int().min(1).max(1000).optional(), status: z.enum(["active", "removed"]).optional() })
      .refine(i => i.familySize !== undefined || i.status !== undefined, "Choose a change.").parse(request.body);
    await transaction(db, async client => {
      const group = await access(client, id, request.user.id, true, true); requireOpen(group);
      const target = await one<Member>(client, `SELECT ${memberColumns} FROM members WHERE group_id=$1 AND id=$2`, [id, memberId]);
      if (!target) throw new HttpError(404, "Family not found.");
      if (target.userId === group.ownerId && input.status === "removed") throw new HttpError(400, "The creator cannot be removed.");
      if (!target.userId && input.status === "active") throw new HttpError(400, "A pending family must accept its invitation first.");
      await client.query("UPDATE members SET family_size=COALESCE($3,family_size),status=COALESCE($4,status) WHERE group_id=$1 AND id=$2", [id, memberId, input.familySize ?? null, input.status ?? null]);
      if (input.status === "removed") await client.query("UPDATE invites SET revoked=true WHERE member_id=$1", [memberId]);
      await audit(client, id, request.user.id, "member.updated", { memberId, ...input, previousFamilySize: target.familySize, previousStatus: target.status });
    });
    return { message: "Family updated. Existing splits and balances are unchanged." };
  });
  app.post("/groups/:groupId/invites", { preHandler: auth }, async request => transaction(db, async client => {
    const group = await access(client, groupId(request.params), request.user.id, true, true); requireOpen(group);
    const { revokePrevious = false } = z.object({ revokePrevious: z.boolean().optional() }).parse(request.body ?? {});
    if (revokePrevious) await client.query("UPDATE invites SET revoked=true WHERE group_id=$1 AND member_id IS NULL", [group.id]);
    const token = newToken();
    await client.query("INSERT INTO invites(id,group_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '7 days')", [randomUUID(), group.id, hashToken(token)]);
    await audit(client, group.id, request.user.id, "invite.created", { revokePrevious });
    return { url: `${config.PUBLIC_WEB_URL}/?invite=${token}` };
  }));
  app.get("/invitations", { preHandler: auth }, async request => ({
    invitations: (await db.query<{ id: string; groupName: string; groupId: string }>(`SELECT i.id,g.name AS "groupName",g.id AS "groupId" FROM invites i JOIN groups g ON g.id=i.group_id
      JOIN members m ON m.id=i.member_id WHERE i.email=$1 AND NOT i.revoked AND i.expires_at>now() AND m.status='pending' AND NOT g.archived`, [request.user.email])).rows
  }));
  async function join(client: Connection, invite: { id: string; group_id: string; member_id: string | null; email: string | null }, user: User) {
    const group = await one<Group>(client, `SELECT ${groupColumns} FROM groups WHERE id=$1 FOR UPDATE`, [invite.group_id]);
    if (!group) throw new HttpError(404, "Trip not found."); requireOpen(group);
    const live = await one(client, "SELECT id FROM users WHERE id=$1 AND verified=true AND deleted_at IS NULL", [user.id]);
    if (!live) throw new HttpError(401, "Your account is no longer active.");
    const valid = await one(client, "SELECT id FROM invites WHERE id=$1 AND NOT revoked AND expires_at>now()", [invite.id]);
    if (!valid) throw new HttpError(404, "Invitation expired or revoked.");
    const existing = await one<{ status: string }>(client, "SELECT status FROM members WHERE group_id=$1 AND user_id=$2", [group.id, user.id]);
    if (existing) {
      if (existing.status === "removed") throw new HttpError(403, "Ask the creator to restore your membership.");
      return { message: "You already belong to this trip.", groupId: group.id };
    }
    if (invite.email && invite.email !== user.email) throw new HttpError(403, "Sign in with the verified email this invitation was sent to.");
    if (invite.member_id && invite.email === user.email) {
      const target = await one(client, "UPDATE members SET user_id=$2,status='active' WHERE id=$1 AND status='pending' AND user_id IS NULL RETURNING id", [invite.member_id, user.id]);
      if (!target) throw new HttpError(409, "This family has already been claimed or removed.");
      await client.query("UPDATE invites SET revoked=true WHERE member_id=$1", [invite.member_id]);
      await audit(client, group.id, user.id, "member.joined", { memberId: invite.member_id });
      return { message: "You joined the trip.", groupId: group.id };
    }
    await client.query("INSERT INTO join_requests(id,group_id,user_id,member_id) VALUES($1,$2,$3,$4) ON CONFLICT(group_id,user_id) DO NOTHING",
      [randomUUID(), group.id, user.id, invite.member_id]);
    await audit(client, group.id, user.id, "join.requested", {});
    return { message: "Join request sent. The creator will approve your family and number of people.", groupId: null };
  }
  app.post("/invitations/:inviteId/accept", { preHandler: auth }, async request => {
    const { inviteId } = z.object({ inviteId: idSchema }).parse(request.params);
    return transaction(db, async client => {
      const invite = await one<{ id: string; group_id: string; member_id: string | null; email: string }>(client,
        "SELECT * FROM invites WHERE id=$1 AND email=$2 AND NOT revoked AND expires_at>now()", [inviteId, request.user.email]);
      if (!invite) throw new HttpError(404, "Invitation expired or unavailable.");
      return join(client, invite, request.user);
    });
  });
  app.post("/invites/accept", { preHandler: auth }, async request => {
    const { token } = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).parse(request.body);
    return transaction(db, async client => {
      const invite = await one<{ id: string; group_id: string; member_id: string | null; email: string | null }>(client,
        "SELECT * FROM invites WHERE token_hash=$1 AND NOT revoked AND expires_at>now()", [hashToken(token)]);
      if (!invite) throw new HttpError(404, "Invitation expired or revoked. Ask the creator for a new link.");
      return join(client, invite, request.user);
    });
  });
  app.post("/groups/:groupId/requests/:requestId", { preHandler: auth }, async request => {
    const { groupId: id, requestId } = z.object({ groupId: idSchema, requestId: idSchema }).parse(request.params);
    const input = z.object({ approve: z.boolean(), familySize: z.number().int().min(1).max(1000).optional(), memberId: idSchema.optional() }).parse(request.body);
    await transaction(db, async client => {
      const group = await access(client, id, request.user.id, true, true); requireOpen(group);
      const req = await one<{ user_id: string; member_id: string | null; display_name: string; email: string }>(client,
        "SELECT r.*,u.display_name,u.email FROM join_requests r JOIN users u ON u.id=r.user_id WHERE r.id=$1 AND r.group_id=$2", [requestId, id]);
      if (!req) throw new HttpError(404, "Join request not found.");
      if (input.approve) {
        if (!input.familySize) throw new HttpError(400, "Set the family's number of people.");
        const targetId = input.memberId ?? req.member_id;
        if (targetId) {
          const target = await one(client, "UPDATE members SET user_id=$3,status='active',family_size=$4 WHERE id=$1 AND group_id=$2 AND user_id IS NULL AND status='pending' RETURNING id", [targetId, id, req.user_id, input.familySize]);
          if (!target) throw new HttpError(409, "This pending family cannot be claimed.");
          await client.query("UPDATE invites SET revoked=true WHERE member_id=$1", [targetId]);
        } else {
          const count = await one<{ count: number }>(client, "SELECT count(*)::int AS count FROM members WHERE group_id=$1", [id]);
          if (count!.count >= 100) throw new HttpError(400, "This trip supports up to 100 families.");
          await client.query("INSERT INTO members(id,group_id,user_id,display_name,email,family_size,status) VALUES($1,$2,$3,$4,$5,$6,'active')",
            [randomUUID(), id, req.user_id, req.display_name, req.email, input.familySize]);
        }
      }
      await client.query("DELETE FROM join_requests WHERE id=$1", [requestId]);
      await audit(client, id, request.user.id, input.approve ? "join.approved" : "join.declined", { userId: req.user_id, ...input });
    });
    return { message: input.approve ? "Family approved." : "Request declined." };
  });

  app.post("/groups/:groupId/entries", { preHandler: auth }, async request => {
    const input = entrySchema.parse(request.body);
    const requestHash = hashToken(JSON.stringify(input));
    return transaction(db, async client => {
      const group = await access(client, groupId(request.params), request.user.id, false, true); requireOpen(group);
      const duplicate = await one<{ data: Entry; request_hash: string; created_by: string; group_id: string }>(client, "SELECT data,request_hash,created_by,group_id FROM entries WHERE id=$1", [input.id]);
      if (duplicate) {
        if (duplicate.request_hash !== requestHash || duplicate.created_by !== request.user.id || duplicate.group_id !== group.id) throw new HttpError(409, "This transaction ID has already been used.");
        return { id: duplicate.data.id };
      }
      const detail = await getDetail(client, group);
      const eligible = (id: string) => detail.members.some(m => m.id === id && m.status !== "removed" && m.familySize > 0);
      const entry: Entry = {
        id: input.id, kind: input.kind, description: input.description, amount: input.amount,
        occurredOn: input.occurredOn, category: "Other", paid: [], shares: [],
        createdBy: request.user.id, createdAt: new Date().toISOString(), confirmed: true, voided: false
      };
      if (input.kind === "expense") {
        if (input.paid.reduce((sum, p) => sum + p.amount, 0) !== input.amount || new Set(input.paid.map(p => p.memberId)).size !== input.paid.length) throw new HttpError(400, "Distinct payer amounts must add up to the expense.");
        if (![...input.paid.map(p => p.memberId), ...input.split.parts.map(p => p.memberId)].every(eligible)) throw new HttpError(400, "Choose participating families with assigned shares.");
        try { entry.shares = splitExpense(input.amount, input.split); }
        catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Invalid split."); }
        entry.paid = input.paid; entry.split = input.split; entry.category = input.category;
      } else if (input.kind === "refund") {
        const original = detail.entries.find(e => e.id === input.originalId && e.kind === "expense" && !e.voided);
        if (!original) throw new HttpError(400, "Choose a non-voided original expense.");
        const previous = detail.entries.filter(e => e.kind === "refund" && e.originalId === original.id && !e.voided);
        const refunded = previous.reduce((sum, e) => sum + e.amount, 0);
        if (input.amount > original.amount - refunded) throw new HttpError(400, "Refund exceeds the remaining original expense.");
        const remaining = (portions: Entry["paid"], key: "paid" | "shares") => portions.map(p => ({
          memberId: p.memberId,
          value: p.amount - previous.reduce((sum, e) => sum + (e[key].find(v => v.memberId === p.memberId)?.amount ?? 0), 0)
        }));
        entry.paid = allocate(input.amount, remaining(original.paid, "paid"));
        entry.shares = allocate(input.amount, remaining(original.shares, "shares"));
        entry.originalId = original.id; entry.category = original.category;
      } else {
        if (input.fromId === input.toId || !eligible(input.fromId) || !eligible(input.toId)) throw new HttpError(400, "Choose two different participating families.");
        const sender = detail.members.find(m => m.id === input.fromId)!;
        const recipient = detail.members.find(m => m.id === input.toId)!;
        if (![sender.userId, recipient.userId, group.ownerId].includes(request.user.id)) throw new HttpError(403, "Only the sender, recipient, or creator may record this transfer.");
        entry.fromId = input.fromId; entry.toId = input.toId;
        entry.confirmed = recipient.userId === request.user.id;
      }
      calculateLedger(detail.members, [...detail.entries, entry]);
      await client.query("INSERT INTO entries(id,group_id,created_by,request_hash,data) VALUES($1,$2,$3,$4,$5)", [entry.id, group.id, request.user.id, requestHash, JSON.stringify(entry)]);
      await audit(client, group.id, request.user.id, `${entry.kind}.recorded`, { entryId: entry.id, amount: entry.amount });
      return { id: entry.id };
    });
  });
  app.post("/groups/:groupId/entries/:entryId/confirm", { preHandler: auth }, async request => {
    const { groupId: id, entryId } = entryParams.parse(request.params);
    await transaction(db, async client => {
      const group = await access(client, id, request.user.id, false, true); requireOpen(group);
      const entry = (await one<{ data: Entry }>(client, "SELECT data FROM entries WHERE id=$1 AND group_id=$2", [entryId, id]))?.data;
      if (!entry || entry.voided || !["advance", "settlement"].includes(entry.kind)) throw new HttpError(400, "This transfer cannot be confirmed.");
      const recipient = await one<{ user_id: string }>(client, "SELECT user_id FROM members WHERE id=$1 AND group_id=$2", [entry.toId, id]);
      if (recipient?.user_id !== request.user.id) throw new HttpError(403, "Only the recipient may confirm receiving this money.");
      if (entry.confirmed) return;
      entry.confirmed = true;
      await client.query("UPDATE entries SET data=$2 WHERE id=$1", [entry.id, JSON.stringify(entry)]);
      await audit(client, id, request.user.id, "transfer.confirmed", { entryId });
    });
    return { message: "Receipt confirmed. Balances updated." };
  });
  app.post("/groups/:groupId/entries/:entryId/void", { preHandler: auth }, async request => {
    const { groupId: id, entryId } = entryParams.parse(request.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(300) }).parse(request.body);
    await transaction(db, async client => {
      const group = await access(client, id, request.user.id, false, true); requireOpen(group);
      const detail = await getDetail(client, group);
      const entry = detail.entries.find(e => e.id === entryId);
      if (!entry) throw new HttpError(404, "Transaction not found.");
      if (entry.createdBy !== request.user.id && group.ownerId !== request.user.id) throw new HttpError(403, "Only the author or creator may reverse this record.");
      if (entry.voided) throw new HttpError(409, "This record is already voided.");
      if (detail.entries.some(e => e.originalId === entryId && !e.voided)) throw new HttpError(409, "Reverse the linked refunds before reversing this expense.");
      entry.voided = true;
      await client.query("UPDATE entries SET data=$2 WHERE id=$1", [entry.id, JSON.stringify(entry)]);
      await audit(client, id, request.user.id, "entry.voided", { entryId, reason, previous: { ...entry, voided: false } });
    });
    return { message: "Record reversed. The original and reason remain in history." };
  });
  app.get("/groups/:groupId/export/:format", { preHandler: auth }, async (request, reply) => {
    const { groupId: id, format } = z.object({ groupId: idSchema, format: z.enum(["xlsx", "pdf", "docx"]) }).parse(request.params);
    const detail = await transaction(db, async client => {
      const group = await access(client, id, request.user.id, false, true);
      return getDetail(client, group);
    });
    const report = await exportReport(detail, format);
    return reply.header("content-type", report.mime).header("content-disposition", `attachment; filename="kinsplit-${id}.${format}"`).send(report.data);
  });
  return app;
}
