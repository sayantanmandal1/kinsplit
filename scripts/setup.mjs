import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = [".env", "backend/.env", "web/.env", "mobile/.env"];
for (const name of files) {
  try {
    await readFile(path.join(root, name));
    console.log(`${name} already exists; leaving it unchanged.`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    let content = await readFile(path.join(root, `${name}.example`), "utf8");
    if (name === ".env") content = content.replace("<REPLACE_ME>", randomBytes(24).toString("base64url"));
    if (name === "backend/.env") {
      const rootEnv = await readFile(path.join(root, ".env"), "utf8");
      const password = rootEnv.match(/^POSTGRES_PASSWORD=(.+)$/m)?.[1]?.trim();
      if (!password || password === "<REPLACE_ME>") throw new Error("Set POSTGRES_PASSWORD in the root .env before setting up the backend.");
      content = content.replace("<REPLACE_ME>", encodeURIComponent(password));
    }
    await writeFile(path.join(root, name), content, { flag: "wx", mode: 0o600 });
    console.log(`Created ${name}.`);
  }
}
console.log("Local configuration ready. Start Docker Compose, then run npm run db:migrate.");
