import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { buildApp } from "./app.js";
import { maintain } from "./maintenance.js";

const config = loadConfig(process.env);
const db = createPool(config);
const app = await buildApp(config, db);
db.on("error", () => app.log.error({ event: "database_pool_error" }, "Database connection failed."));
const timer = setInterval(() => { void maintain(db).catch(() => app.log.error({ event: "maintenance_failed" }, "Expired-record cleanup failed.")); }, 3600000);
timer.unref();
const shutdown = async () => { clearInterval(timer); await app.close(); await db.end(); };
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
try {
  await db.query("SELECT version FROM schema_migrations WHERE version=3").then(result => { if (!result.rowCount) throw new Error("Apply migrations first."); });
  await maintain(db);
  await app.listen({ port: config.PORT, host: config.HOST });
} catch {
  app.log.error({ event: "startup_failed" }, "Startup failed. Check PostgreSQL connectivity, migrations, and configuration.");
  await shutdown();
  process.exitCode = 1;
}
