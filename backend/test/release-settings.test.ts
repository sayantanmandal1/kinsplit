import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/release-settings.mjs", import.meta.url));

function check(args: string[], overrides: Record<string, string> = {}) {
  const directory = mkdtempSync(join(tmpdir(), "kinsplit-signing-test-"));
  const destination = join(directory, "test.jks");
  const bytes = randomBytes(1200);
  try {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: {
        ...process.env, PLAY_KEY: "", UPLOAD_KEY_BASE64: bytes.toString("base64"),
        KINSPLIT_RELEASE_KEYSTORE: destination, KINSPLIT_KEYSTORE_PASSWORD: "test-password",
        KINSPLIT_KEY_ALIAS: "upload", KINSPLIT_KEY_PASSWORD: "test-password",
        EXPO_PUBLIC_API_URL: "https://kinsplit-api.vercel.app",
        EXPO_PUBLIC_WEB_URL: "https://kinsplit-web.vercel.app",
        GITHUB_RUN_NUMBER: "1", KINSPLIT_ANDROID_VERSION_CODE: "1", KINSPLIT_APP_VERSION: "1.0.0",
        ...overrides
      }
    });
    assert.ifError(result.error);
    const written = existsSync(destination);
    if (written) assert.deepEqual(readFileSync(destination), bytes);
    return { status: result.status, stderr: result.stderr, written };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

test("manual signed builds do not need Google Play publishing credentials", () => {
  const result = check(["--build-only"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.written, true);
});

test("publishing still requires a Google Play service account", () => {
  const result = check([]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing release secret: PLAY_KEY/);
  assert.equal(result.written, false);
});

test("manual build settings reject invalid versions, URLs and missing signing secrets", () => {
  const invalid: Record<string, string>[] = [
    { KINSPLIT_ANDROID_VERSION_CODE: "100000" },
    { KINSPLIT_ANDROID_VERSION_CODE: "0" },
    { KINSPLIT_APP_VERSION: "preview" },
    { EXPO_PUBLIC_API_URL: "http://localhost:3001" },
    { KINSPLIT_KEYSTORE_PASSWORD: "" }
  ];
  for (const overrides of invalid) {
    const result = check(["--build-only"], overrides);
    assert.notEqual(result.status, 0, JSON.stringify(overrides));
    assert.equal(result.written, false);
  }
});
