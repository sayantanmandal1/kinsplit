import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("signing preflight unlocks a real private key and rejects mismatched credentials without exposing them", () => {
  const directory = mkdtempSync(join(tmpdir(), "kinsplit-signing-regression-"));
  const key = join(directory, "test.jks");
  const executable = process.platform === "win32" ? "keytool.exe" : "keytool";
  const keytool = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", executable) : executable;
  const env = {
    ...process.env,
    KINSPLIT_RELEASE_KEYSTORE: key,
    KINSPLIT_KEY_ALIAS: "upload",
    KINSPLIT_KEYSTORE_PASSWORD: "store-test+password=",
    KINSPLIT_KEY_PASSWORD: "different-key/password="
  };
  try {
    const generated = spawnSync(keytool, [
      "-genkeypair", "-noprompt", "-storetype", "JKS", "-keystore", key,
      "-alias", "upload", "-keyalg", "RSA", "-keysize", "2048",
      "-validity", "1", "-dname", "CN=Signing Regression",
      "-storepass:env", "KINSPLIT_KEYSTORE_PASSWORD", "-keypass:env", "KINSPLIT_KEY_PASSWORD"
    ], { env, encoding: "utf8", timeout: 30000 });
    assert.ifError(generated.error);
    assert.equal(generated.status, 0, generated.stderr);
    const script = fileURLToPath(new URL("../../scripts/verify-android-signing.mjs", import.meta.url));
    const cases: Record<string, string>[] = [
      {},
      { KINSPLIT_KEY_PASSWORD: "wrong-key-password" },
      { KINSPLIT_KEYSTORE_PASSWORD: "wrong-store-password" },
      { KINSPLIT_KEY_ALIAS: "missing-alias" }
    ];
    for (const [index, overrides] of cases.entries()) {
      const result = spawnSync(process.execPath, [script], { env: { ...env, ...overrides }, encoding: "utf8", timeout: 40000 });
      assert.ifError(result.error);
      if (index === 0) assert.equal(result.status, 0, result.stderr);
      else {
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /Cannot unlock the Android upload private key/);
      }
      for (const password of [env.KINSPLIT_KEYSTORE_PASSWORD, env.KINSPLIT_KEY_PASSWORD, overrides.KINSPLIT_KEY_PASSWORD, overrides.KINSPLIT_KEYSTORE_PASSWORD]) {
        if (password) assert.equal((result.stdout + result.stderr).includes(password), false);
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
