import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from "node:crypto";
import nodemailer from "nodemailer";
import type { FastifyRequest, FastifyReply } from "fastify";
import type { User } from "@kinsplit/shared";
import { one, type Connection } from "./db.js";
import type { Config } from "./config.js";

const scrypt = (password: string, salt: string): Promise<Buffer> => new Promise((resolve, reject) => {
  scryptCallback(password, salt, 64, (error, key) => { if (error) reject(error); else resolve(key); });
});
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = await scrypt(password, salt);
  return `${salt}:${derived.toString("hex")}`;
}
export async function checkPassword(password: string, stored: string) {
  const [salt, key] = stored.split(":");
  const derived = await scrypt(password, salt);
  return timingSafeEqual(derived, Buffer.from(key, "hex"));
}
export class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}
declare module "fastify" {
  interface FastifyRequest { user: User; sessionHash: string }
}
export const userSelect = 'id, email, username, display_name AS "displayName"';
export function authGuard(db: Connection, config: Config) {
  return async (request: FastifyRequest) => {
    const bearer = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    const cookie = request.headers.cookie?.split(";").map(c => c.trim()).find(c => c.startsWith("ks_session="))?.slice(11);
    const token = bearer ?? cookie;
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(401, "Please sign in.");
    // SECURITY_NOTE: cookie-authenticated writes require the exact trusted browser origin.
    if (!bearer && !["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.origin !== config.WEB_ORIGIN) {
      throw new HttpError(403, "Untrusted browser origin.");
    }
    request.sessionHash = hashToken(token);
    const row = await one<User>(db, `SELECT u.id,u.email,u.username,u.display_name AS "displayName"
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.expires_at>now() AND u.verified=true`, [request.sessionHash]);
    if (!row) throw new HttpError(401, "Your session has expired. Please sign in again.");
    request.user = row;
  };
}
export function sessionCookie(reply: FastifyReply, token: string, config: Config, clear = false) {
  reply.header("set-cookie", `ks_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${clear ? 0 : 604800}${config.NODE_ENV === "production" ? "; Secure" : ""}`);
}
export function createMailer(config: Config) {
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURE,
    requireTLS: config.NODE_ENV === "production" && !config.SMTP_SECURE,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
    tls: { rejectUnauthorized: true },
    connectionTimeout: 10000, socketTimeout: 10000
  });
  return async (to: string, subject: string, text: string) => {
    await transport.sendMail({ from: config.MAIL_FROM, to, subject, text });
  };
}
