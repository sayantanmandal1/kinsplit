import type { IncomingMessage, ServerResponse } from "node:http";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";

type Request = IncomingMessage & { query?: Record<string, string | string[]>; body?: unknown };
export default async function proxy(req: Request, res: ServerResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json");
  const configured = process.env.API_ORIGIN;
  if (!configured) {
    res.statusCode = 503;
    res.end(JSON.stringify({ message: "The API is not connected yet. Configure API_ORIGIN in Vercel." }));
    return;
  }
  try {
    const origin = new URL(configured);
    if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/") throw new Error("Invalid API origin.");
    const requestUrl = new URL(req.url ?? "/", "https://proxy.invalid");
    const path = req.query?.path ?? requestUrl.searchParams.get("path") ?? "";
    if (typeof path !== "string" || !/^[a-zA-Z0-9_/-]+$/.test(path) || path.includes("..") || path.startsWith("/") || path === "support/webhook" || path.startsWith("internal/")) {
      res.statusCode = 400; res.end(JSON.stringify({ message: "Invalid API route." })); return;
    }
    requestUrl.searchParams.delete("path");
    const target = new URL(`/${path}`, origin);
    target.search = requestUrl.searchParams.toString();
    const headers = new Headers();
    for (const key of ["content-type", "authorization", "cookie", "origin", "accept"]) {
      const value = req.headers[key];
      if (typeof value === "string") headers.set(key, value);
    }
    const site = process.env.PUBLIC_WEB_URL;
    if (!site || new URL(site).protocol !== "https:") throw new Error("Configure the canonical HTTPS PUBLIC_WEB_URL.");
    if (req.headers.origin && req.headers.origin !== new URL(site).origin) {
      res.statusCode = 403; res.end(JSON.stringify({ message: "Untrusted browser origin." })); return;
    }
    headers.set("origin", new URL(site).origin);
    const secret = process.env.PROXY_SHARED_SECRET;
    const ip = req.headers["x-forwarded-for"]?.toString().split(",")[0].trim();
    if (!secret || secret.length < 32 || !ip || !isIP(ip)) throw new Error("Configure proxy signing and use Vercel's trusted client IP.");
    const stamp = String(Date.now());
    headers.set("x-ks-client-ip", ip);
    headers.set("x-ks-timestamp", stamp);
    headers.set("x-ks-signature", createHmac("sha256", secret).update(`${stamp}:${ip}`).digest("hex"));
    // SECURITY_NOTE: never relay user-controlled forwarding headers or arbitrary destinations.
    let body: Buffer | undefined;
    if (!["GET", "HEAD"].includes(req.method ?? "")) {
      if (req.body !== undefined) body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
      else {
        const chunks: Buffer[] = []; let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 65536) { res.statusCode = 413; res.end(JSON.stringify({ message: "Request too large." })); return; }
          chunks.push(Buffer.from(chunk));
        }
        body = Buffer.concat(chunks);
      }
      if (body.length > 65536) { res.statusCode = 413; res.end(JSON.stringify({ message: "Request too large." })); return; }
    }
    const upstream = await fetch(target, { method: req.method, headers, body: body ? new Uint8Array(body) : undefined, redirect: "error", signal: AbortSignal.timeout(25000) });
    for (const key of ["content-type", "content-disposition", "retry-after"]) {
      const val = upstream.headers.get(key); if (val) res.setHeader(key, val);
    }
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) res.setHeader("set-cookie", cookies);
    res.statusCode = upstream.status;
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    console.error(JSON.stringify({ event: "api_proxy_failed" }));
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ message: "The service is temporarily unavailable. Please try again." }));
  }
}
