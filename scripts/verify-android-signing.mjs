import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const name of ["KINSPLIT_RELEASE_KEYSTORE", "KINSPLIT_KEYSTORE_PASSWORD", "KINSPLIT_KEY_ALIAS", "KINSPLIT_KEY_PASSWORD"]) {
  if (!process.env[name]) throw new Error(`Missing release signing configuration: ${name}`);
}
const directory = mkdtempSync(join(tmpdir(), "kinsplit-key-check-"));
try {
  const request = join(directory, "validation.csr");
  const executable = process.platform === "win32" ? "keytool.exe" : "keytool";
  const keytool = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", executable) : executable;
  // Listing a keystore does not unlock its private key; a CSR proves both passwords work.
  const result = spawnSync(keytool, [
    "-certreq", "-keystore", process.env.KINSPLIT_RELEASE_KEYSTORE,
    "-alias", process.env.KINSPLIT_KEY_ALIAS, "-file", request,
    "-storepass:env", "KINSPLIT_KEYSTORE_PASSWORD",
    "-keypass:env", "KINSPLIT_KEY_PASSWORD"
  ], { encoding: "utf8", timeout: 30000, windowsHide: true });
  if (result.error) throw new Error("Unable to run the signing check. Configure Java 17 and keytool.", { cause: result.error });
  if (result.status !== 0) throw new Error("Cannot unlock the Android upload private key. Check ANDROID_KEYSTORE_BASE64, ANDROID_KEY_ALIAS, ANDROID_KEYSTORE_PASSWORD and ANDROID_KEY_PASSWORD against the same original keystore. Copy values only, without labels or extra whitespace. Do not generate a replacement key.");
  if (statSync(request).size === 0) throw new Error("Android signing validation produced an empty certificate request.");
  console.log("Android upload private key and signing passwords verified.");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
