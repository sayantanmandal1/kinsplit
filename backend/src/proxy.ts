import { isIP } from "node:net";
import type { FastifyRequest } from "fastify";
import { signatureValid } from "./payments.js";
import type { Config } from "./config.js";

export function rateLimitIdentity(request: Pick<FastifyRequest, "ip" | "headers">, config: Config) {
  const ip = request.headers["x-ks-client-ip"];
  const stamp = request.headers["x-ks-timestamp"];
  const signature = request.headers["x-ks-signature"];
  if (config.PROXY_SHARED_SECRET.length >= 32 && typeof ip === "string" && isIP(ip) && typeof stamp === "string" &&
    /^\d{13}$/.test(stamp) && Math.abs(Date.now() - Number(stamp)) < 30000 && typeof signature === "string" &&
    signatureValid(`${stamp}:${ip}`, signature, config.PROXY_SHARED_SECRET)) return ip;
  const vercelIp = request.headers["x-forwarded-for"];
  if (config.VERCEL === "1" && typeof vercelIp === "string" && isIP(vercelIp)) return vercelIp;
  return request.ip;
}
