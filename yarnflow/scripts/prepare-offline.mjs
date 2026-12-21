import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const assets = (await readdir("dist/assets")).sort().map((name) => "/assets/" + name);
const version = createHash("sha256")
  .update(assets.join("\n"))
  .digest("hex")
  .slice(0, 12);
const readOr = (path, fallback) => readFile(path, "utf8").catch(() => fallback);
// What the service worker saves for offline use, in the order it saves them (one at a time, while the phone is in
// use): first the files both pages load at once, then the fonts, styles and the screens' code, then pictures.
// The scanner's result pictures (artwork/scanner-outcomes/still, about 2.4 MB) are left out: they only show beside a
// fresh scan result, which needs the network anyway, and the browser's own cache keeps those already seen.
const firstLoad = new Set([...((await readOr("dist/index.html", "")) + (await readOr("dist/scan.html", ""))).matchAll(/["'](\/assets\/[^"']+)["']/g)].map((match) => match[1]));
const artwork = new Set((await readdir("artwork/scanner-outcomes/still").catch(() => [])).filter((name) => name.endsWith(".webp")).map((name) => name.slice(0, -5)));
const isArtwork = (path) => { const found = path.match(/^\/assets\/(.+)-[\w-]{8}\.webp$/); return !!found && artwork.has(found[1]); };
const rank = (path) => firstLoad.has(path) ? 0 : /\.woff2$/.test(path) ? 1 : /\.css$/.test(path) ? 2 : /\.js$/.test(path) ? 3 : 4;
const offline = assets.filter((path) => !isArtwork(path)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
let worker = await readFile("public/sw.js", "utf8");
worker = worker.replace(
  "const CACHE='yarnflow-shell-v1';",
  `const CACHE='yarnflow-${version}';`,
);
worker = worker.replace(
  "cache.addAll(['/','/icon.svg'])",
  `cache.addAll(${JSON.stringify(["/", "/offline.html", "/icon.svg", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest", ...offline])})`,
);
worker = worker.replace(
  "const PUBLIC_SHELL=['/','/icon.svg'];",
  `const PUBLIC_SHELL=${JSON.stringify(["/", "/offline.html", "/icon.svg", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest", ...offline])};`,
);
if (worker.includes("const CACHE='yarnflow-shell-v1';") || worker.includes("cache.addAll(['/','/icon.svg'])") || worker.includes("const PUBLIC_SHELL=['/','/icon.svg'];")) throw new Error("Offline shell transform did not apply");
await writeFile("dist/sw.js", worker);
console.log(`Offline shell prepared: ${offline.length} of ${assets.length} local assets (scanner result pictures left out).`);
