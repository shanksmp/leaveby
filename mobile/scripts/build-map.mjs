// Packs the website's 3D map into one page that ships inside the app, so opening the app downloads no code.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const root = new URL("../../", import.meta.url), here = new URL("../", import.meta.url), at = (p, base = root) => new URL(p, base).pathname;
const worker = readFileSync(at("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8");
// The website serves the map's helper script as a file. Here it's part of the page.
const inline = { name: "worker", setup(b) {
  b.onLoad({ filter: /transit-map\.ts$/ }, ({ path }) => {
    const code = readFileSync(path, "utf8"), was = 'new URL("/maplibre/maplibre-gl-worker.mjs", location.href).href';
    if (!code.includes(was)) throw new Error("The map's helper script is loaded differently now: update build-map.mjs");
    return { contents: code.replace(was, "(globalThis as any).MAP_WORKER"), loader: "ts" };
  });
} };
const out = await build({ entryPoints: [at("map/page.ts", here)], bundle: true, minify: true, format: "iife", target: "safari16", write: false, outdir: "out", nodePaths: [at("node_modules")], plugins: [inline], legalComments: "inline" });
const js = out.outputFiles.find((f) => f.path.endsWith(".js")).text, css = out.outputFiles.find((f) => f.path.endsWith(".css")).text;
const safe = (s) => s.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
const look = readFileSync(at("app/globals.css"), "utf8").split("\n").filter((l) => /^\.(me|goal|tag|puck) \{/.test(l)).join("\n");
const scripts = [`globalThis.MAP_WORKER=URL.createObjectURL(new Blob([${safe(JSON.stringify(worker))}],{type:"text/javascript"}));`, safe(js)];
// What the page may do: run these two scripts and the map's helper, and fetch map tiles. Nothing else, even if a map file were tampered with.
const allowed = scripts.map((s) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`).join(" ");
const policy = `default-src 'none'; script-src ${allowed} blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; connect-src https://tiles.openfreemap.org blob:; base-uri 'none'; form-action 'none'`;
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<style>${css}
:root{--ink:#13222a}html,body,#map{position:fixed;inset:0;margin:0;background:#e6eaea;overflow:hidden;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}.maplibregl-canvas{touch-action:none!important}.maplibregl-ctrl-attrib{font:11px/1.4 system-ui!important}.maplibregl-ctrl-bottom-right{bottom:var(--sheet,240px)!important}
${look}</style><div id="map"></div>
${scripts.map((s) => `<script>${s}</script>`).join("\n")}</html>`;
mkdirSync(at("assets/made", here), { recursive: true });
writeFileSync(at("assets/made/map.json", here), JSON.stringify({ html }));
console.log(`map page: ${(html.length / 1e6).toFixed(1)} MB`);
