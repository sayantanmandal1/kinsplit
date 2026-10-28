import { writeFileSync } from "node:fs";
import { createPrivateKey } from "node:crypto";

const buildOnly = process.argv[2] === "--build-only";
if (process.argv.slice(2).some(argument => argument !== "--build-only")) throw new Error("Unknown release settings argument.");
for (const name of ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_WEB_URL"]) {
  const url = new URL(process.env[name] || "");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/" || ["localhost", "example.com", "api.example.com"].includes(url.hostname)) throw new Error(`Configure a real HTTPS origin for ${name}.`);
}
for (const name of ["UPLOAD_KEY_BASE64", "KINSPLIT_RELEASE_KEYSTORE", "KINSPLIT_KEYSTORE_PASSWORD", "KINSPLIT_KEY_ALIAS", "KINSPLIT_KEY_PASSWORD", ...(!buildOnly ? ["PLAY_KEY"] : [])]) {
  if (!process.env[name]) throw new Error(`Missing release secret: ${name}`);
}
if (!buildOnly) {
  const key = JSON.parse(process.env.PLAY_KEY);
  if (key.type !== "service_account" || typeof key.client_email !== "string" || !key.client_email.endsWith(".iam.gserviceaccount.com")) throw new Error("Provide a Google Play service-account key.");
  createPrivateKey(key.private_key);
}
const encoded = process.env.UPLOAD_KEY_BASE64.replace(/\s+/g, "");
if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error("Upload keystore must be base64.");
const bytes = Buffer.from(encoded, "base64");
if (bytes.length < 1000) throw new Error("Invalid Android upload keystore.");
const run = Number(process.env.GITHUB_RUN_NUMBER);
if (!Number.isSafeInteger(run) || run < 1 || run + 100000 > 2100000000) throw new Error("Invalid release run number.");
if (buildOnly) {
  const code = Number(process.env.KINSPLIT_ANDROID_VERSION_CODE);
  if (!Number.isSafeInteger(code) || code < 1 || code >= 100000) throw new Error("Manual builds must use a version code between 1 and 99999.");
  if (!/^\d+\.\d+\.\d+$/.test(process.env.KINSPLIT_APP_VERSION || "")) throw new Error("Use a three-part app version, such as 1.0.0.");
}
writeFileSync(process.env.KINSPLIT_RELEASE_KEYSTORE, bytes, { mode: 0o600 });
console.log("Release settings validated. Signing material is limited to the temporary runner.");
