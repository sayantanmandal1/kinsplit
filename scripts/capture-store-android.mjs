import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import sharp from "sharp";

const [serial, destination] = process.argv.slice(2);
if (!/^emulator-\d+$/.test(serial || "") || !destination) {
  throw new Error("Usage: node scripts/capture-store-android.mjs emulator-5554 <output-directory>");
}
const adbPath = process.env.ADB || join(process.env.ANDROID_HOME || "", "platform-tools", process.platform === "win32" ? "adb.exe" : "adb");
const output = resolve(destination);
const sourceCommit = process.env.KINSPLIT_CAPTURE_SOURCE_COMMIT;
if (!/^[a-f0-9]{40}$/.test(sourceCommit || "")) throw new Error("Set KINSPLIT_CAPTURE_SOURCE_COMMIT to the captured APK's full source commit.");
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "capture.json"), JSON.stringify({ status: "capture-in-progress", sourceCommit }, null, 2));
function adb(...args) {
  const result = spawnSync(adbPath, ["-s", serial, ...args], { timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`adb ${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout;
}
function shell(...args) { return adb("shell", ...args).toString().trim(); }
const { width, height } = await sharp(adb("exec-out", "screencap", "-p")).metadata();
if (!width || !height || Math.min(width, height) < 1080) throw new Error("Capture display must have at least 1080 pixels on each side.");
const decode = value => value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
function nodes() {
  for (let attempt = 0; attempt < 3; attempt++) {
    shell("rm", "-f", "/sdcard/kinsplit-capture.xml");
    const result = shell("uiautomator", "dump", "/sdcard/kinsplit-capture.xml");
    if (result.includes("dumped to:")) {
      return [...shell("cat", "/sdcard/kinsplit-capture.xml").matchAll(/<node\b[^>]+>/g)].map(([tag]) =>
        Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, decode(value)])));
    }
    console.warn(`Native accessibility dump not ready (attempt ${attempt + 1}/3): ${result || "empty response"}`);
    shell("sleep", "1");
  }
  throw new Error("Cannot obtain a fresh native accessibility tree.");
}
function matches(node, label) {
  const bounds = node.bounds?.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  const visible = bounds && Number(bounds[3]) > Number(bounds[1]) && Number(bounds[4]) > Number(bounds[2]);
  return visible && (node.text === label || node["content-desc"] === label || node["resource-id"] === label);
}
function swipe(down = false) {
  shell("input", "swipe", Math.round(width / 2), Math.round(height * (down ? .4 : .8)),
    Math.round(width / 2), Math.round(height * (down ? .8 : .4)), "1000");
}
async function find(label, scroll = false) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const node = nodes().find(node => matches(node, label));
    if (node) return node;
    if (scroll) swipe();
    else await sleep(500);
  }
  throw new Error(`Native control not found: ${label}`);
}
async function tap(label, scroll = false) {
  const node = await find(label, scroll);
  tapNode(node, label);
  await sleep(300);
}
function tapNode(node, label) {
  const bounds = node.bounds?.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!bounds) throw new Error(`Missing native bounds: ${label}`);
  shell("input", "tap", Math.round((Number(bounds[1]) + Number(bounds[3])) / 2),
    Math.round((Number(bounds[2]) + Number(bounds[4])) / 2));
}
async function align(label) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const node = await find(label, true);
    const top = Number(node.bounds.match(/\[(\d+),(\d+)\]/)[2]);
    const delta = top - Math.round(height * .18);
    if (delta < 50) return;
    const start = Math.round(height * .85);
    shell("input", "swipe", Math.round(width / 2), start, Math.round(width / 2),
      Math.max(Math.round(height * .2), start - delta), "1000");
  }
}
async function enter(label, value) {
  await tap(label, true);
  await sleep(700);
  shell("input", "text", value);
  await hideKeyboard();
  if (label === "email" && !(await find(label)).text.includes(value)) throw new Error("Email input did not retain the entered value.");
}
async function hideKeyboard() {
  // The desktop profile has a hardware keyboard; Back closes its app window.
  if (process.env.KINSPLIT_CAPTURE_DESKTOP === "true") return;
  await sleep(500);
  const keyboard = shell("dumpsys", "input_method");
  if (/\bmInputShown=true\b/.test(keyboard) && /\bmIsInputViewShown=true\b/.test(keyboard)) shell("input", "keyevent", "4");
}
async function capture(name) {
  await sleep(500);
  const bytes = adb("exec-out", "screencap", "-p");
  const image = await sharp(bytes).metadata();
  if (image.width !== width || image.height !== height) throw new Error("Display dimensions changed during capture.");
  writeFileSync(join(output, name), bytes);
  console.log(`Captured ${name}: ${width} x ${height}`);
}
const login = JSON.parse(readFileSync(".tools/store-capture-login.json", "utf8"));
if (process.env.KINSPLIT_CAPTURE_DESKTOP === "true") shell("settings", "put", "secure", "show_ime_with_hard_keyboard", "0");
shell("am", "force-stop", "com.sayonaralabs.kinsplit");
shell("pm", "clear", "com.sayonaralabs.kinsplit");
shell("cmd", "uimode", "night", "yes");
shell("am", "start", "-n", "com.sayonaralabs.kinsplit/.MainActivity");
await find("Less math. More memories.");
if (process.env.KINSPLIT_CAPTURE_DESKTOP === "true") {
  if (width !== 1920 || height !== 1080 || shell("wm", "density") !== "Physical density: 160") {
    throw new Error("Desktop capture expects the API 34 desktop profile at 1920 x 1080, 160 dpi.");
  }
  const content = nodes().find(node => node["resource-id"] === "android:id/content");
  const frame = content?.bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!frame) throw new Error("Cannot locate the Android desktop app window.");
  if (Number(frame[3]) - Number(frame[1]) < width * .9) {
    // API 34 desktop caption controls at 160 dpi; verify expansion before proceeding.
    shell("input", "tap", Number(frame[3]) - 63, Number(frame[2]) - 21);
    await sleep(700);
    const maximized = nodes().find(node => node["resource-id"] === "android:id/content")?.bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (!maximized || Number(maximized[3]) - Number(maximized[1]) < width * .9) throw new Error("Desktop maximize control did not expand the app.");
  }
}
for (let index = 0; index < 4; index++) swipe(true);
await enter("email", login.email);
await enter("password", login.password);
await tap("Sign in", true);
await tap("Open trip →");
await find("Bali Trip 2026");
await capture("01-trip-overview.png");
await tap("Families", true);
for (let index = 0; index < 8; index++) swipe(true);
await align("San");
await capture("02-family-balances.png");
for (let index = 0; index < 8; index++) swipe(true);
await tap("Insights", true);
for (let index = 0; index < 8; index++) swipe(true);
await align("Where the money went");
await capture("03-trip-insights.png");
for (let index = 0; index < 8; index++) swipe(true);
await tap("+ Add expense", true);
await enter("description", "Island activities");
await enter("amount-in-inr", "10000");
await tap("☑ Diya · 1 people", true);
let arjunWeight;
for (let attempt = 0; attempt < 8 && !arjunWeight; attempt++) {
  arjunWeight = nodes().find(node => node["resource-id"] === "people-weight" && node.text === "5");
  if (!arjunWeight) swipe(true);
}
if (!arjunWeight) throw new Error("Arjun's expense-only weight was not found.");
tapNode(arjunWeight, "Arjun weight");
shell("input", "keyevent", "123");
shell("input", "keyevent", "67");
shell("input", "text", "3");
await hideKeyboard();
for (let index = 0; index < 8; index++) swipe(true);
await align("Who shares this?");
await capture("04-expense-preview.png");
writeFileSync(join(output, "capture.json"), JSON.stringify({
  status: "draft-native-test-build-not-final-signed-release",
  capturedAt: new Date().toISOString(), serial, width, height,
  device: shell("getprop", "ro.product.model"),
  android: shell("getprop", "ro.build.version.release"),
  virtualDevice: adb("emu", "avd", "name").toString().trim(),
  display: shell("wm", "size"),
  density: shell("wm", "density"),
  sourceCommit,
  sampleData: "Fictional local fixture; no production accounts or payments",
  screenshots: ["01-trip-overview.png", "02-family-balances.png", "03-trip-insights.png", "04-expense-preview.png"]
}, null, 2));
