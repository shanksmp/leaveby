// Turns OpenStreetMap streets and paths into small squares of walking map, only where an 'L' station is within reach:
//   public/walk/<x>_<y>.json   one square kilometre each: named stretches of street between junctions
//   public/walk/index.json     which squares exist, and where each station's doors are
// Usage: node scripts/build-walk.mjs <folder of Overpass answers (.json)>
// Derived from OpenStreetMap, so these files are under the Open Database License like the original.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "../tests/hooks.mjs";
const { toModel } = await import("../lib/geo.ts"), { network } = await import("../lib/server/network.ts");
const dir = process.argv[2], out = new URL("../public/walk/", import.meta.url), net = network();
const REACH = 2700, SIDE = 1000, UNIT = 2; // metres from a station; size of a square; stored steps per metre

const pos = new Map(), ways = new Map(), doors = [], touch = new Set();
for (const f of readdirSync(dir).filter((f) => /^\d+\.json$/.test(f))) for (const e of JSON.parse(readFileSync(join(dir, f), "utf8")).elements) {
  if (e.type === "node") { pos.set(e.id, toModel(e.lon, e.lat).map((v) => Math.round(v * UNIT) / UNIT)); if (e.tags?.railway && !/^(private|no)$/.test(e.tags.access ?? "")) doors.push(e.id); }
  else ways.set(e.id, e);
}
const SHORT = { North: "N", South: "S", East: "E", West: "W", Street: "St", Avenue: "Ave", Boulevard: "Blvd", Drive: "Dr", Road: "Rd", Place: "Pl", Court: "Ct", Parkway: "Pkwy", Lane: "Ln", Terrace: "Ter", Highway: "Hwy" };
const short = (n) => n.split(" ").map((w, i, a) => (i === 0 || i >= a.length - 2 ? SHORT[w] ?? w : w)).join(" ");
const near = (p) => net.stations.some((s) => Math.abs(s.x - p[0]) + Math.abs(s.y - p[1]) < REACH);

// ---------- which ways people walk ----------
// Sidewalks run beside streets that are already here, and streets have the names, so sidewalks only serve to join paths up.
const links = new Map(); // node -> [{ to, name }]
const join2 = (a, b, name, svc) => { if (a === b) return; for (const [p, q] of [[a, b], [b, a]]) { if (!links.has(p)) links.set(p, []); const l = links.get(p); if (!l.some((x) => x.to === q)) l.push({ to: q, name, svc }); } };
const walks = new Map(), side = (a, b) => { for (const [p, q] of [[a, b], [b, a]]) walks.get(p)?.push(q) ?? walks.set(p, [q]); }; // sidewalks and crossings
for (const w of ways.values()) {
  const t = w.tags, name = t.name ? short(t.name) : "";
  if (/sidewalk|crossing|traffic_island|link|access_aisle/.test(t.footway ?? "")) { if (!/^(private|no)$/.test(t.access ?? "")) for (let i = 0; i < w.nodes.length; i++) { touch.add(w.nodes[i]); if (i) side(w.nodes[i - 1], w.nodes[i]); } continue; }
  if (/^(private|no)$/.test(t.access ?? "") && !/yes|designated|permissive/.test(t.foot ?? "")) continue;
  if (/^(private|no)$/.test(t.foot ?? "")) continue;
  if ((t.highway === "trunk" && !t.foot) || /^Lower /.test(t.name ?? "") || t.indoor === "yes" || t.motorroad === "yes") continue;
  for (let i = 1; i < w.nodes.length; i++) { const a = w.nodes[i - 1], b = w.nodes[i]; if (pos.has(a) && pos.has(b) && near(pos.get(a))) join2(a, b, name, t.highway === "service"); }
}
const len = (a, b) => { const p = pos.get(a), q = pos.get(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };

// ---------- sidewalks that are the only sensible way through (stadiums, plazas, bridges) ----------
const reach = (from, next, max) => { // shortest distances out to `max` metres
  const cost = new Map([[from, 0]]), prev = new Map(), open = [[0, from]], done = new Set();
  while (open.length) {
    let k = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[k][0]) k = i;
    const [c, a] = open[k]; open[k] = open.at(-1); open.pop(); if (done.has(a)) continue; done.add(a);
    for (const b of next(a, from)) { if (!pos.has(b)) continue; const d = c + len(a, b); if (d < max && d < (cost.get(b) ?? Infinity)) { cost.set(b, d); prev.set(b, a); open.push([d, b]); } }
  }
  return { cost, prev };
};
{
  const base = new Set(links.keys()), add = [];
  for (const a of base) {
    if (!walks.has(a) || !near(pos.get(a))) continue;
    const s = reach(a, (n, f) => (n !== f && base.has(n) ? [] : walks.get(n) ?? []), 500), ends = [...s.cost].filter(([b]) => b > a && base.has(b));
    if (!ends.length) continue;
    const g = reach(a, (n) => links.get(n).map((l) => l.to), Math.max(...ends.map((e) => e[1])) * 1.4 + 60);
    for (const [b, d] of ends) if ((g.cost.get(b) ?? Infinity) > d * 1.4 + 60) { const p = [b]; while (p.at(-1) !== a) p.push(s.prev.get(p.at(-1))); add.push(p); }
  }
  // A sidewalk is known by the street it runs beside.
  const named = new Map(), spotOf = (x, y) => `${Math.floor(x / 30)},${Math.floor(y / 30)}`;
  for (const [a, l] of links) for (const { to, name } of l) if (name && to > a) {
    const p = pos.get(a), q = pos.get(to), n = Math.ceil(len(a, to) / 15) || 1;
    for (let i = 0; i <= n; i++) { const k = spotOf(p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n), c = named.get(k); if (!c) named.set(k, [[p, q, name]]); else if (c.at(-1)[0] !== p) c.push([p, q, name]); }
  }
  const beside = (a, b) => {
    const p = pos.get(a), q = pos.get(b), m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], L = len(a, b); let best = 22, name = "";
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const [c, d, n] of named.get(spotOf(m[0] + 30 * i, m[1] + 30 * j)) ?? []) {
      const dx = d[0] - c[0], dy = d[1] - c[1], M = Math.hypot(dx, dy); if (!M || !L || Math.abs(dx * (q[0] - p[0]) + dy * (q[1] - p[1])) < 0.9 * L * M) continue;
      const u = Math.max(0, Math.min(1, ((m[0] - c[0]) * dx + (m[1] - c[1]) * dy) / (M * M))), off = Math.hypot(m[0] - c[0] - u * dx, m[1] - c[1] - u * dy);
      if (off < best) { best = off; name = n; }
    }
    return name;
  };
  for (const p of add) for (let i = 1; i < p.length; i++) join2(p[i - 1], p[i], beside(p[i - 1], p[i]), false);
  console.log("sidewalk stretches kept", add.length);
}

// ---------- join up paths that only met the street through a sidewalk ----------
const pieces = () => { const id = new Map(), size = []; for (const s of links.keys()) { if (id.has(s)) continue; const k = size.length, todo = [s]; id.set(s, k); let n = 0; while (todo.length) { const a = todo.pop(); n++; for (const { to } of links.get(a)) if (!id.has(to)) { id.set(to, k); todo.push(to); } } size.push(n); } return { id, size, big: (a) => size[id.get(a)] > 400 }; }; // Skokie and O'Hare are islands of their own
const cell = (x, y) => `${Math.floor(x / 40)},${Math.floor(y / 40)}`;
for (let round = 0; round < 3; round++) {
  const { id, big } = pieces(), grid = new Map(); let made = 0;
  for (const a of links.keys()) { const p = pos.get(a), c = cell(...p); if (!grid.has(c)) grid.set(c, []); grid.get(c).push(a); }
  for (const a of [...links.keys()]) {
    if (big(a) || !(touch.has(a) || links.get(a).length === 1)) continue;
    const p = pos.get(a); let best = 32, to = null;
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const b of grid.get(cell(p[0] + 40 * i, p[1] + 40 * j)) ?? []) if (id.get(b) !== id.get(a)) { const d = len(a, b); if (d < best) { best = d; to = b; } }
    if (to !== null) { join2(a, to, "", false); made++; }
  }
  if (!made) break; console.log("joined", made);
}
{ const { size, big } = pieces(); let lost = 0; for (const a of [...links.keys()]) if (!big(a)) { links.delete(a); lost++; } console.log(`areas of ${size.filter((n) => n > 400).join(", ")} points, dropped ${lost} cut-off points`); }
// Dead-end access roads (car parks, loading docks) lead nowhere.
for (let again = true; again;) { again = false; for (const [a, l] of links) if (l.length === 1 && l[0].svc) { const b = l[0].to; links.delete(a); links.set(b, links.get(b).filter((x) => x.to !== a)); again = true; } }

// ---------- station doors ----------
const keep = new Set(), at = new Map(net.stations.map((s) => [s.id, []]));
const all = [...links.keys()].map((n) => [n, pos.get(n)]);
const closest = (p) => { let best = Infinity, n = null; for (const [k, q] of all) { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; if (d < best) { best = d; n = k; } } return { n, d: Math.sqrt(best) }; };
for (const d of new Set(doors)) {
  const p = pos.get(d), s = net.stations.map((s) => ({ s, d: Math.hypot(s.x - p[0], s.y - p[1]) })).sort((a, b) => a.d - b.d)[0];
  if (s.d < 220) { const c = closest(p); if (c.d < 40) at.get(s.s.id).push(c.n); }
}
let worst = [];
const onStreet = (s) => { // a station with no mapped door: 'L' stations are named after the street they open onto
  const street = s.name === "Rosemont" ? "River" : s.name; let best = 260, n = null;
  for (const [k, q] of all) if (links.get(k).some((x) => x.name.split(" ").includes(street))) { const d = Math.hypot(q[0] - s.x, q[1] - s.y); if (d < best) { best = d; n = k; } }
  return n;
};
for (const s of net.stations) { const c = closest([s.x, s.y]), l = at.get(s.id); worst.push([Math.round(c.d), `${s.name} ${s.lines[0]} (${links.get(c.n)[0].name || "path"}, ${l.length} doors)`]); if (!l.length) { const n = onStreet(s); l.push(n ?? c.n); console.log("no door mapped:", s.name, "->", links.get(n ?? c.n).map((x) => x.name).join("/")); } else if (c.d < 25) l.push(c.n); l.forEach((n) => keep.add(n)); }
console.log("station to street, furthest:", worst.sort((a, b) => b[0] - a[0]).slice(0, 5).map((w) => w.join(" m ")).join("; "));

// ---------- stretches between junctions ----------
const simplify = (p, tol = 2) => { if (p.length < 3) return p; const [a, b] = [p[0], p.at(-1)], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; let far = 0, k = 0; for (let i = 1; i < p.length - 1; i++) { const u = L ? Math.max(0, Math.min(1, ((p[i][0] - a[0]) * dx + (p[i][1] - a[1]) * dy) / L)) : 0, d = Math.hypot(p[i][0] - a[0] - u * dx, p[i][1] - a[1] - u * dy); if (d > far) { far = d; k = i; } } return far > tol ? [...simplify(p.slice(0, k + 1), tol).slice(0, -1), ...simplify(p.slice(k), tol)] : [a, b]; };
const node = (a) => { const l = links.get(a); return keep.has(a) || l.length !== 2 || l[0].name !== l[1].name; };
const tiles = new Map(), used = new Set(); let count = 0;
for (const a of links.keys()) if (node(a)) for (const first of links.get(a)) {
  if (used.has(`${a}>${first.to}`)) continue;
  const path = [a, first.to]; let prev = a, cur = first.to;
  while (!node(cur)) { const n = links.get(cur).find((x) => x.to !== prev); prev = cur; cur = n.to; path.push(cur); }
  used.add(`${a}>${first.to}`); used.add(`${cur}>${prev}`); if (cur === a && path.length < 4) continue;
  const pts = simplify(path.map((n) => pos.get(n))), key = `${Math.floor(pts[0][0] / SIDE)}_${Math.floor(pts[0][1] / SIDE)}`;
  if (!tiles.has(key)) tiles.set(key, { n: [""], e: [] });
  const t = tiles.get(key); let i = t.n.indexOf(first.name); if (i < 0) i = t.n.push(first.name) - 1;
  const flat = [i]; let x = 0, y = 0; for (const p of pts) { const X = Math.round(p[0] * UNIT), Y = Math.round(p[1] * UNIT); flat.push(X - x, Y - y); x = X; y = Y; }
  t.e.push(flat); count++;
}
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
let bytes = 0; for (const [k, t] of tiles) { const s = JSON.stringify(t); bytes += s.length; writeFileSync(new URL(`${k}.json`, out), s); }
writeFileSync(new URL("index.json", out), JSON.stringify({ tiles: [...tiles.keys()], doors: Object.fromEntries([...at].map(([id, l]) => [id, [...new Set(l)].map((n) => pos.get(n).map((v) => Math.round(v * UNIT)))])) }));
console.log(`${tiles.size} squares, ${count} stretches, ${(bytes / 1e6).toFixed(1)} MB in all`);
