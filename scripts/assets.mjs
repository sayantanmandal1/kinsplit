import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../mobile/assets/", import.meta.url));
await mkdir(directory, { recursive: true });
const artwork = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 64 64"><path d="M17 42C12 21 29 13 48 15c2 22-13 35-27 25m-3 10 22-28m-15 17 1-13m2 10 12-1" fill="none" stroke="#f1f5e8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: "#137c70" } }).composite([{ input: Buffer.from(artwork) }]).png().toFile(`${directory}icon.png`);
await sharp(Buffer.from(artwork)).png().toFile(`${directory}adaptive-icon.png`);
await sharp(Buffer.from(artwork)).resize(512, 512).png().toFile(`${directory}splash.png`);
const store = fileURLToPath(new URL("../mobile/store/", import.meta.url));
await mkdir(store, { recursive: true });
await sharp(`${directory}icon.png`).resize(512, 512).png().toFile(`${store}icon.png`);
const feature = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500"><rect width="1024" height="500" fill="#137c70"/><circle cx="934" cy="480" r="290" fill="#1e897b"/><circle cx="1030" cy="540" r="225" fill="#299785"/><g transform="translate(735 103) scale(3.2)">${artwork.match(/<path[^>]+\/>/)[0]}</g><text x="76" y="185" fill="#f1f5e8" font-family="sans-serif" font-size="66" font-weight="600" letter-spacing="-2">KinSplit</text><text x="80" y="255" fill="#f1f5e8" font-family="sans-serif" font-size="30">Good company. Fair shares.</text><text x="80" y="313" fill="#d2e6dc" font-family="sans-serif" font-size="21">One shared trip. Every family accounted for.</text><text x="80" y="418" fill="#d2e6dc" font-family="sans-serif" font-size="16" letter-spacing="2">SAYONARA LABS</text></svg>`;
await sharp(Buffer.from(feature)).png().toFile(`${store}feature-graphic.png`);
console.log("Generated original KinSplit Android brand assets.");
