import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const directory = new URL("../node_modules/deepmerge/", import.meta.url);
const hashes = {
  "index.js": "12440c84957c1990ea2d5e33dc0091722dc1dc1585c6d20e0c780e568ffa9d30",
  "dist/cjs.js": "2e5160f84a1141bd927264afe4d15766f1e6cf07daef182b37ff53fea121de7d",
  "dist/umd.js": "f33e6596482d1fb5c7c427f8ef92f2aa849eea9223acd974176b2fb27ddbf73a"
};
const assignment = /^(\s*)destination\[key\] = (.+?)(;?)$/gm;
const definition = /^(\s*)Object\.defineProperty\(destination, key, \{ value: (.+?), enumerable: true, configurable: true, writable: true \}\)(;?)$/gm;
const digest = value => createHash("sha256").update(value).digest("hex");

export function verifyDeepmergePatch(apply = false) {
  const manifest = JSON.parse(readFileSync(new URL("package.json", directory), "utf8"));
  if (manifest.version !== "4.3.1") throw new Error("Review the deepmerge mitigation before changing its version.");
  for (const [file, hash] of Object.entries(hashes)) {
    const path = new URL(file, directory);
    const source = readFileSync(path, "utf8");
    const unpatched = source.replace(definition, "$1destination[key] = $2$3");
    if (digest(unpatched) !== hash) throw new Error(`Unrecognized deepmerge artifact: ${file}`);
    const patched = unpatched.replace(assignment, "$1Object.defineProperty(destination, key, { value: $2, enumerable: true, configurable: true, writable: true })$3");
    if (patched === unpatched) throw new Error(`No patch sites found: ${file}`);
    if (apply) writeFileSync(path, patched);
    else if (source !== patched) throw new Error(`Missing deepmerge prototype mitigation: ${file}. Run npm run postinstall.`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Partial installs (e.g. the API-only Vercel build) may omit deepmerge entirely; nothing to patch then.
  if (!existsSync(new URL("package.json", directory))) {
    console.log("deepmerge not installed; skipping prototype-assignment mitigation.");
    process.exit(0);
  }
  verifyDeepmergePatch(true);
  console.log("Applied guarded deepmerge 4.3.1 prototype-assignment mitigation.");
}
