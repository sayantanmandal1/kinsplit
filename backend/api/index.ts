import { loadConfig } from "../src/config.js";
import { createPool } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { functionHandler } from "../src/function.js";

export default functionHandler(async () => {
  if (process.env.VERCEL === "1" && process.env.NODEJS_HELPERS !== "0") throw new Error("Disable Vercel Node helpers so Fastify owns raw request bodies.");
  const config = loadConfig(process.env);
  const db = createPool(config);
  try {
    const migration = await db.query("SELECT version FROM schema_migrations WHERE version=3");
    if (!migration.rowCount) throw new Error("Apply migrations before deploying.");
    const app = await buildApp(config, db);
    db.on("error", () => app.log.error({ event: "database_pool_error" }, "Database connection failed."));
    app.addHook("onClose", async () => { await db.end(); });
    await app.ready();
    return app;
  } catch (error) { await db.end(); throw error; }
});
