import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { emailSchema, passwordSchema, type User } from "@kinsplit/shared";
import { authGuard, checkPassword, hashToken, HttpError, newToken, sessionCookie } from "./auth.js";
import { one, transaction, type Database, type Connection } from "./db.js";
import type { Config } from "./config.js";

export async function eraseAccount(db: Connection, userId: string) {
  const user = await one<{ email: string; deleted_at: string | null }>(db, "SELECT email,deleted_at FROM users WHERE id=$1 FOR NO KEY UPDATE", [userId]);
  if (!user || user.deleted_at) throw new HttpError(400, "The account is no longer available.");
  const groups = await db.query<{ id: string; owner_id: string }>(`SELECT g.id,g.owner_id FROM groups g
    WHERE g.owner_id=$1 OR EXISTS(SELECT 1 FROM members m WHERE m.group_id=g.id AND (m.user_id=$1 OR (m.user_id IS NULL AND m.email=$2)))
    ORDER BY g.id FOR UPDATE`, [userId, user.email]);
  for (const group of groups.rows) {
    const count = await one<{ count: number }>(db, "SELECT count(*)::int AS count FROM members WHERE group_id=$1 AND (user_id IS DISTINCT FROM $2)", [group.id, userId]);
    if (group.owner_id === userId && count!.count === 0) {
      for (const query of [
        "DELETE FROM audit WHERE group_id=$1", "DELETE FROM entries WHERE group_id=$1",
        "DELETE FROM join_requests WHERE group_id=$1", "DELETE FROM invites WHERE group_id=$1",
        "DELETE FROM members WHERE group_id=$1", "DELETE FROM groups WHERE id=$1"
      ]) await db.query(query, [group.id]);
      continue;
    }
    // SECURITY_NOTE: preserve allocation amounts, but erase identifying free text and all nested audit payloads.
    await db.query(`UPDATE members SET display_name='Deleted member',email=NULL,phone=NULL,status='removed'
      WHERE group_id=$1 AND (user_id=$2 OR (user_id IS NULL AND email=$3))`, [group.id, userId, user.email]);
    await db.query(`UPDATE entries SET data=jsonb_set(data,'{description}','"Description removed"'),request_hash='redacted'
      WHERE group_id=$1 AND created_by=$2`, [group.id, userId]);
    await db.query("UPDATE audit SET detail='{}'::jsonb WHERE group_id=$1", [group.id]);
    await db.query(`DELETE FROM invites WHERE group_id=$1 AND (email=$2 OR member_id IN
      (SELECT id FROM members WHERE group_id=$1 AND user_id=$3))`, [group.id, user.email, userId]);
    if (group.owner_id === userId) {
      await db.query("UPDATE groups SET archived=true,creator_deleted=true,name='Archived shared trip' WHERE id=$1", [group.id]);
      await db.query("DELETE FROM invites WHERE group_id=$1", [group.id]);
      await db.query("DELETE FROM join_requests WHERE group_id=$1", [group.id]);
    }
    await db.query("INSERT INTO audit(id,group_id,actor_id,action,detail) VALUES($1,$2,$3,'account.deleted','{}')", [randomUUID(), group.id, userId]);
  }
  await db.query("DELETE FROM invites WHERE email=$1", [user.email]);
  await db.query("DELETE FROM join_requests WHERE user_id=$1", [userId]);
  await db.query("DELETE FROM challenges WHERE user_id=$1", [userId]);
  await db.query("DELETE FROM sessions WHERE user_id=$1", [userId]);
  await db.query("UPDATE support_orders SET user_id=NULL WHERE user_id=$1", [userId]);
  await db.query(`UPDATE users SET email=$2,username=$3,display_name='Deleted member',phone=NULL,
    password_hash='',verified=false,deleted_at=now() WHERE id=$1`, [userId, `${randomUUID()}@deleted.invalid`, `deleted_${randomUUID().replaceAll("-", "")}`]);
}
export function accountRoutes(app: FastifyInstance, db: Database, config: Config, sendMail: (to: string, subject: string, text: string) => Promise<void>) {
  const auth = authGuard(db, config);
  const limit = { rateLimit: { max: 5, timeWindow: "15 minutes" } };
  app.post("/account/delete", { preHandler: auth, config: limit }, async (request, reply) => {
    const { password } = z.object({ password: passwordSchema, confirmation: z.literal("DELETE") }).parse(request.body);
    await transaction(db, async client => {
      const current = await one<{ password_hash: string; verified: boolean }>(client, "SELECT password_hash,verified FROM users WHERE id=$1 FOR NO KEY UPDATE", [request.user.id]);
      if (!current?.verified || !await checkPassword(password, current.password_hash)) throw new HttpError(401, "The password is incorrect. You can also request deletion by email.");
      await eraseAccount(client, request.user.id);
    });
    sessionCookie(reply, "", config, true);
    return { message: "Your account has been deleted. Shared allocations remain without your identifying profile." };
  });
  app.post("/account/delete/request", { config: limit }, async request => {
    const { email } = z.object({ email: emailSchema }).parse(request.body);
    await transaction(db, async client => {
      const user = await one<User>(client, "SELECT id FROM users WHERE email=$1 AND deleted_at IS NULL FOR NO KEY UPDATE", [email]);
      if (!user) return;
      const token = newToken();
      await client.query("DELETE FROM challenges WHERE user_id=$1 AND kind='delete'", [user.id]);
      await client.query("INSERT INTO challenges(token_hash,user_id,kind,expires_at) VALUES($1,$2,'delete',now()+interval '30 minutes')", [hashToken(token), user.id]);
      await sendMail(email, "Confirm KinSplit account deletion", `Someone requested deletion of your KinSplit account. No data has been deleted yet.\nRead the consequences and explicitly confirm within 30 minutes:\n${config.PUBLIC_WEB_URL}/delete-account#delete=${token}\n\nIgnore this email if you did not request deletion.`);
    });
    return { message: "If an account exists, we sent a deletion confirmation email. Nothing is deleted until you confirm." };
  });
  app.post("/account/delete/confirm", { config: limit }, async (request, reply) => {
    const { token } = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), confirmation: z.literal("DELETE") }).parse(request.body);
    await transaction(db, async client => {
      const challenge = await one<{ user_id: string }>(client, "SELECT user_id FROM challenges WHERE token_hash=$1 AND kind='delete' AND expires_at>now()", [hashToken(token)]);
      if (!challenge) throw new HttpError(400, "This deletion link is invalid or expired. Request a new link.");
      await client.query("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", [challenge.user_id]);
      const valid = await one(client, "SELECT user_id FROM challenges WHERE token_hash=$1 AND kind='delete' AND expires_at>now()", [hashToken(token)]);
      if (!valid) throw new HttpError(400, "This deletion link is invalid or expired. Request a new link.");
      await eraseAccount(client, challenge.user_id);
    });
    sessionCookie(reply, "", config, true);
    return { message: "Your account has been deleted. You can close this page." };
  });
}
