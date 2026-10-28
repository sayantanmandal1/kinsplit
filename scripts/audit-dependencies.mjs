import { spawnSync } from "node:child_process";
import { verifyDeepmergePatch } from "./patch-deepmerge.mjs";

verifyDeepmergePatch();
const result = spawnSync(process.platform === "win32" ? process.env.ComSpec : "npm",
  process.platform === "win32" ? ["/d", "/s", "/c", "npm audit --json"] : ["audit", "--json"],
  { encoding: "utf8" });
if (result.error) throw result.error;
const report = JSON.parse(result.stdout);
if (report.error || !report.vulnerabilities || ![0, 1].includes(result.status)) {
  throw new Error("Dependency audit did not return a valid vulnerability report.");
}
const advisory = "https://github.com/advisories/GHSA-gcqx-w48m-w2h4";
function covered(name, ancestors = new Set()) {
  if (ancestors.has(name)) return false;
  const item = report.vulnerabilities[name];
  if (!item || !item.via.length) return false;
  const next = new Set([...ancestors, name]);
  return item.via.every(via => typeof via === "string" ? covered(via, next)
    : name === "deepmerge" && via.url === advisory &&
      item.nodes.every(node => node === "node_modules/deepmerge"));
}
const blocked = Object.keys(report.vulnerabilities).filter(name => !covered(name));
if (blocked.length) {
  console.error(JSON.stringify({ event: "dependency_audit_failed", packages: blocked, vulnerabilities: report.vulnerabilities }, null, 2));
  process.exitCode = 1;
} else {
  console.log(`Dependency audit passed. ${Object.keys(report.vulnerabilities).length} registry findings covered only by the verified local deepmerge patch (${advisory}).`);
}
