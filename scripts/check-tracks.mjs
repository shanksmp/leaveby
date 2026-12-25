// How close are the finished tracks to the real rails in OpenStreetMap?
// Usage: node scripts/check-tracks.mjs <osm-rail.json>
import { readFileSync } from "node:fs";
import { toModel } from "../lib/geo.ts";
const raw = JSON.parse(readFileSync(new URL("../public/network.json", import.meta.url), "utf8")), grid = new Map(), C = 60;
for (const w of JSON.parse(readFileSync(process.argv[2], "utf8")).elements) {
  const p = w.geometry.map((g) => toModel(g.lon, g.lat));
  for (let i = 1; i < p.length; i++) { const [a, b] = [p[i - 1], p[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 25) || 1;
    for (let k = 0; k <= n; k++) { const c = `${Math.floor((a[0] + (b[0] - a[0]) * k / n) / C)},${Math.floor((a[1] + (b[1] - a[1]) * k / n) / C)}`; if (!grid.has(c)) grid.set(c, new Set()); grid.get(c).add([a, b]); } }
}
const un = (a) => { let s = 0; return a.map((v) => (s += v)); }, all = [];
for (const p of raw.patterns) {
  const x = un(un(p.x)), y = un(un(p.y)), d = x.map((_, i) => { const X = x[i] / 10, Y = y[i] / 10; let best = 99;
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const [a, b] of grid.get(`${Math.floor(X / C) + i},${Math.floor(Y / C) + j}`) ?? []) {
      const dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((X - a[0]) * dx + (Y - a[1]) * dy) / (dx * dx + dy * dy || 1))); best = Math.min(best, Math.hypot(a[0] + u * dx - X, a[1] + u * dy - Y)); }
    return best; });
  all.push(...d); const s = [...d].sort((a, b) => a - b); console.log(p.line.padEnd(5), p.dest.padEnd(16), "median", s[s.length >> 1].toFixed(1), "m  95%", s[Math.floor(s.length * .95)].toFixed(1), "m  worst", s.at(-1).toFixed(1), "m");
}
all.sort((a, b) => a - b); console.log(`all ${all.length} points: median ${all[all.length >> 1].toFixed(1)} m, 99% within ${all[Math.floor(all.length * .99)].toFixed(1)} m`);
