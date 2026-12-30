// Turns OpenStreetMap sidewalks and crossings into small squares, used to move a walk from the middle of the street to the side of it:
//   public/walk/side/<x>_<y>.json   one square kilometre each. f: names that are only for walking. e: [kind, x, y, then steps], kind 0 sidewalk, 1 marked crossing, 2 other crossing
//   public/walk/side/index.json     which squares exist, and where the way into each station really is, beside the door point the walk ends at
// Usage, after build-walk.mjs: node scripts/build-sidewalks.mjs <the same folder of Overpass answers (.json)>
// Derived from OpenStreetMap, so these files are under the Open Database License like the original.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "../tests/hooks.mjs";
const { toModel } = await import("../lib/geo.ts"), { network } = await import("../lib/server/network.ts");
const dir = process.argv[2], walk = new URL("../public/walk/", import.meta.url), out = new URL("side/", walk), net = network();
const REACH = 2700, SIDE = 1000, UNIT = 2; // as in build-walk.mjs
const pos = new Map(), ways = new Map(), entrances = new Set();
for (const f of readdirSync(dir).filter((f) => /^\d+\.json$/.test(f))) for (const e of JSON.parse(readFileSync(join(dir, f), "utf8")).elements) {
  if (e.type === "node") { pos.set(e.id, toModel(e.lon, e.lat).map((v) => Math.round(v * UNIT))); if (e.tags?.railway && !/^(private|no)$/.test(e.tags.access ?? "")) entrances.add(e.id); }
  else ways.set(e.id, e);
}
const SHORT = { North: "N", South: "S", East: "E", West: "W", Street: "St", Avenue: "Ave", Boulevard: "Blvd", Drive: "Dr", Road: "Rd", Place: "Pl", Court: "Ct", Parkway: "Pkwy", Lane: "Ln", Terrace: "Ter", Highway: "Hwy" };
const short = (n) => n.split(" ").map((w, i, a) => (i === 0 || i >= a.length - 2 ? SHORT[w] ?? w : w)).join(" ");
const near = (p) => net.stations.some((s) => Math.abs(s.x - p[0] / UNIT) + Math.abs(s.y - p[1] / UNIT) < REACH);
const shut = (t) => /^(private|no)$/.test(t.access ?? "") || /^(private|no)$/.test(t.foot ?? "") || t.indoor === "yes" || t.tunnel === "yes" || +(t.layer ?? 0) < 0 || +(t.level ?? 0) < 0;

const count = new Map(), kept = [], cars = new Set(), feet = new Set();
for (const w of ways.values()) {
  const t = w.tags, part = t.footway ?? (t.cycleway === "sidewalk" ? "sidewalk" : "");
  if (t.name) (/^(footway|pedestrian|path|steps|cycleway)$/.test(t.highway) ? feet : cars).add(short(t.name));
  if (!/^(sidewalk|crossing|traffic_island|link)$/.test(part) || shut(t)) continue;
  const n = w.nodes.filter((a) => pos.has(a)); if (n.length < 2 || !near(pos.get(n[0]))) continue;
  kept.push({ n, kind: part !== "crossing" ? 0 : /^(unmarked|no)$/.test(t.crossing ?? "") || t["crossing:markings"] === "no" ? 2 : 1 });
  n.forEach((a, i) => count.set(a, (count.get(a) ?? 0) + (i && i < n.length - 1 ? 1 : 2)));
}
const simplify = (p, tol = 2) => { if (p.length < 3) return p; const [a, b] = [p[0], p.at(-1)], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; let far = 0, k = 0; for (let i = 1; i < p.length - 1; i++) { const u = L ? Math.max(0, Math.min(1, ((p[i][0] - a[0]) * dx + (p[i][1] - a[1]) * dy) / L)) : 0, d = Math.hypot(p[i][0] - a[0] - u * dx, p[i][1] - a[1] - u * dy); if (d > far) { far = d; k = i; } } return far > tol ? [...simplify(p.slice(0, k + 1), tol).slice(0, -1), ...simplify(p.slice(k), tol)] : [a, b]; };
const tiles = new Map(); let km = 0;
for (const { n, kind } of kept) for (let i = 0; i < n.length - 1;) {
  let j = i + 1; while (j < n.length - 1 && count.get(n[j]) < 2) j++; // from one meeting point to the next
  const pts = simplify(n.slice(i, j + 1).map((a) => pos.get(a))), flat = [kind]; let x = 0, y = 0;
  for (const p of pts) { flat.push(p[0] - x, p[1] - y); [x, y] = p; }
  for (const k of new Set([pts[0], pts.at(-1)].map((p) => `${Math.floor(p[0] / UNIT / SIDE)}_${Math.floor(p[1] / UNIT / SIDE)}`))) { if (!tiles.has(k)) tiles.set(k, { f: [], e: [] }); tiles.get(k).e.push(flat); }
  for (let k = 1; k < pts.length; k++) km += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]) / UNIT / 1000; i = j;
}
const only = new Set([...feet].filter((n) => !cars.has(n))), index = JSON.parse(readFileSync(new URL("index.json", walk), "utf8"));
for (const k of index.tiles) { const t = tiles.get(k); if (t) t.f = JSON.parse(readFileSync(new URL(`${k}.json`, walk), "utf8")).n.filter((n) => only.has(n)); }
const gates = {};
for (const a of entrances) {
  const p = pos.get(a), s = net.stations.map((s) => ({ s, d: Math.hypot(s.x - p[0] / UNIT, s.y - p[1] / UNIT) })).sort((x, y) => x.d - y.d)[0]; if (s.d >= 220) continue;
  const door = (index.doors[s.s.id] ?? []).map((q) => ({ q, d: Math.hypot(q[0] - p[0], q[1] - p[1]) / UNIT })).sort((x, y) => x.d - y.d)[0];
  if (door && door.d < 40) (gates[s.s.id] ??= []).push([...door.q, ...p]);
}
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
let bytes = 0, most = 0; for (const [k, t] of tiles) { const s = JSON.stringify(t); bytes += s.length; most = Math.max(most, s.length); writeFileSync(new URL(`${k}.json`, out), s); }
writeFileSync(new URL("index.json", out), JSON.stringify({ tiles: [...tiles.keys()], gates }));
console.log(`${tiles.size} squares, ${Math.round(km)} km, ${(bytes / 1e6).toFixed(1)} MB, largest ${Math.round(most / 1e3)} kB, ${Object.values(gates).flat().length} ways into ${Object.keys(gates).length} stations, names only for walking: ${only.size}`);
