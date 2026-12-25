// Turns the City of Chicago's street centre lines into one small file of house numbers:
//   public/addresses.json   for each street: runs of [number, x, y] to read between
// Usage: node scripts/build-addresses.mjs <folder of part*.json from data.cityofchicago.org/resource/pr57-gg9e.json>
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toModel } from "../lib/geo.ts";
const dir = process.argv[2], TOL = 12, streets = new Map();
for (const f of readdirSync(dir).filter((f) => /^part\d+\.json$/.test(f))) for (const r of JSON.parse(readFileSync(join(dir, f), "utf8"))) {
  const num = (k) => +r[k] || 0, ends = (a, b) => [num(a), num(b)].filter(Boolean);
  const from = ends("l_f_add", "r_f_add"), to = ends("l_t_add", "r_t_add");
  if (!r.street_nam || !r.the_geom || !from.length || !to.length || /^(P|V)$/.test(r.status ?? "") || /RAMP|\bLOWER\b|^RA?MP$/.test(`${r.street_nam} ${r.street_typ ?? ""}`)) continue;
  let pts = r.the_geom.coordinates.flat().map(([x, y]) => toModel(x, y)), up = Math.min(...from) <= Math.min(...to);
  if (!up) pts = pts.reverse();
  const [lo, hi] = up ? [Math.min(...from), Math.max(...to)] : [Math.min(...to), Math.max(...from)], key = [r.pre_dir, r.street_nam, r.street_typ, r.suf_dir].map((v) => v ?? "").join("|");
  let len = 0; const at = pts.map((p, i) => (len += i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0));
  if (!streets.has(key)) streets.set(key, []);
  streets.get(key).push(pts.map((p, i) => [lo + ((hi - lo) * at[i]) / (len || 1), ...p]));
}
// Leave out every point that reading between its neighbours gets right to within a few metres.
const thin = (p) => {
  if (p.length < 3) return p; const a = p[0], b = p.at(-1); let far = 0, k = 0;
  for (let i = 1; i < p.length - 1; i++) { const u = b[0] > a[0] ? (p[i][0] - a[0]) / (b[0] - a[0]) : 0, d = Math.hypot(a[1] + u * (b[1] - a[1]) - p[i][1], a[2] + u * (b[2] - a[2]) - p[i][2]); if (d > far) { far = d; k = i; } }
  return far > TOL ? [...thin(p.slice(0, k + 1)).slice(0, -1), ...thin(p.slice(k))] : [a, b];
};
const out = []; let points = 0;
for (const [key, segs] of [...streets].sort()) {
  const runs = [];
  for (const s of segs.sort((a, b) => a[0][0] - b[0][0])) {
    const run = runs.find((r) => { const e = r.at(-1); return s[0][0] >= e[0] - 2 && s[0][0] - e[0] <= 60 && Math.hypot(s[0][1] - e[1], s[0][2] - e[2]) < 40; });
    if (run) { if (Math.hypot(s[0][1] - run.at(-1)[1], s[0][2] - run.at(-1)[2]) < 3 && run.length > 1) run.pop(); run.push(...s); } // the last number of a block and the first of the next share a corner
    else runs.push([...s]);
  }
  const [d, n, t, x] = key.split("|");
  out.push([d, n, t, x, ...runs.map((r) => { let q = [0, 0, 0]; return thin(r).flatMap((p) => { const v = p.map(Math.round), o = v.map((c, i) => c - q[i]); q = v; points++; return o; }); })]);
}
writeFileSync(new URL("../public/addresses.json", import.meta.url), JSON.stringify(out));
console.log(`${out.length} streets, ${points} points`);
