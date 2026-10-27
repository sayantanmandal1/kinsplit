import { writeFileSync } from "node:fs";
import { createPrivateKey } from "node:crypto";

for (const name of ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_WEB_URL"]) {
  const url = new URL(process.env[name] || "");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/" || ["localhost", "example.com", "api.example.com"].includes(url.hostname)) throw new Error(`Configure a real HTTPS origin for ${name}.`);
}
for (const name of ["UPLOAD_KEY_BASE64", "KINSPLIT_RELEASE_KEYSTORE", "KINSPLIT_KEYSTORE_PASSWORD", "KINSPLIT_KEY_ALIAS", "KINSPLIT_KEY_PASSWORD", "PLAY_KEY"]) {
  if (!process.env[name]) throw new Error(`Missing release secret: ${name}`);
}
const key = JSON.parse(process.env.PLAY_KEY);
if (key.type !== "service_account" || typeof key.client_email !== "string" || !key.client_email.endsWith(".iam.gserviceaccount.com")) throw new Error("Provide a Google Play service-account key.");
createPrivateKey(key.private_key);
const encoded = process.env.UPLOAD_KEY_BASE64.replace(/\s+/g, "");
if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error("Upload keystore must be base64.");
const bytes = Buffer.from(encoded, "base64");
if (bytes.length < 1000) throw new Error("Invalid Android upload keystore.");
const run = Number(process.env.GITHUB_RUN_NUMBER);
if (!Number.isSafeInteger(run) || run < 1 || run + 100000 > 2100000000) throw new Error("Invalid release run number.");
writeFileSync(process.env.KINSPLIT_RELEASE_KEYSTORE, bytes, { mode: 0o600 });
console.log("Release settings validated. Signing material is limited to the temporary runner.");
