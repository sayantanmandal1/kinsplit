import { z } from "zod";

const boolean = z.enum(["true", "false"]).transform(value => value === "true");
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  DATABASE_URL: z.string().url(),
  DATABASE_TLS: boolean.default(false),
  DATABASE_CA_CERT: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(10).default(3),
  CRON_SECRET: z.string().default(""),
  VERCEL: z.enum(["1"]).optional(),
  WEB_ORIGIN: z.url(),
  PUBLIC_WEB_URL: z.url(),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  SMTP_SECURE: boolean.default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().min(1),
  SUPPORT_ENABLED: boolean.default(false),
  RAZORPAY_KEY_ID: z.string().default(""),
  RAZORPAY_KEY_SECRET: z.string().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(""),
  PROXY_SHARED_SECRET: z.string().default(""),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  LOG_RETENTION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  DATA_REGION: z.string().default("Not configured for public launch"),
  PLAY_STORE_URL: z.union([z.literal(""), z.url()]).default("")
});
export function loadConfig(env: NodeJS.ProcessEnv) {
  const config = schema.parse(env);
  if (config.NODE_ENV === "production") {
    if (![config.WEB_ORIGIN, config.PUBLIC_WEB_URL].every(url => new URL(url).protocol === "https:")) {
      throw new Error("Production web URLs must use HTTPS.");
    }
    if (!config.DATABASE_TLS) throw new Error("Production PostgreSQL requires verified TLS.");
    if (!config.SMTP_SECURE && config.SMTP_PORT !== 587) throw new Error("Production SMTP requires TLS or STARTTLS on port 587.");
    if (config.PROXY_SHARED_SECRET.length < 32) throw new Error("Production requires a strong proxy signing secret shared only with Vercel.");
    if (config.DATA_REGION.includes("Not configured")) throw new Error("Set the actual data hosting region before production startup.");
    if (config.VERCEL && config.CRON_SECRET.length < 32) throw new Error("Vercel requires a strong CRON_SECRET for scheduled cleanup.");
  }
  if (config.SUPPORT_ENABLED && (!/^rzp_(test|live)_[A-Za-z0-9]+$/.test(config.RAZORPAY_KEY_ID) || config.RAZORPAY_KEY_SECRET.length < 16 || config.RAZORPAY_WEBHOOK_SECRET.length < 16)) {
    throw new Error("Support payments require complete Razorpay credentials and webhook secret.");
  }
  for (const url of [config.PLAY_STORE_URL].filter(Boolean)) {
    if (new URL(url).protocol !== "https:") throw new Error("External links must use HTTPS.");
  }
  return config;
}
export type Config = ReturnType<typeof loadConfig>;
