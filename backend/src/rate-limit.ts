import { createHash } from "node:crypto";
import type { FastifyRateLimitStore, FastifyRateLimitStoreCtor } from "@fastify/rate-limit";
import type { Database } from "./db.js";
import { z } from "zod";

export function databaseRateLimitStore(db: Database): FastifyRateLimitStoreCtor {
  class Store implements FastifyRateLimitStore {
    constructor(private readonly scope = "global") {}
    incr(key: string, callback: Parameters<FastifyRateLimitStore["incr"]>[1], timeWindow: number) {
      // SECURITY_NOTE: hash addresses before persistence; one atomic upsert shares quotas across function instances.
      const digest = createHash("sha256").update(`${this.scope}:${key}`).digest("hex");
      void db.query<{ current: number; ttl: number }>(`
        INSERT INTO rate_limits(key,hits,expires_at) VALUES($1,1,now()+$2*interval '1 millisecond')
        ON CONFLICT(key) DO UPDATE SET
          hits=CASE WHEN rate_limits.expires_at<=now() THEN 1 ELSE LEAST(rate_limits.hits+1,1000000) END,
          expires_at=CASE WHEN rate_limits.expires_at<=now() THEN now()+$2*interval '1 millisecond' ELSE rate_limits.expires_at END
        RETURNING hits AS current, GREATEST(1,EXTRACT(EPOCH FROM expires_at-now())*1000)::int AS ttl`,
      [digest, timeWindow]).then(result => callback(null, result.rows[0]), error => callback(error));
    }
    child(options: unknown) {
      const { routeInfo } = z.object({ routeInfo: z.object({ method: z.union([z.string(), z.array(z.string())]), url: z.string() }) }).parse(options);
      return new Store(JSON.stringify([routeInfo.method, routeInfo.url]));
    }
  }
  return class extends Store { constructor() { super(); } };
}
