// Turns CTA's public timetable (GTFS) and OpenStreetMap rail lines into two small files:
//   public/network.json  tracks, stations and typical running times (sent to the browser)
//   data/timetable.json  every scheduled 'L' trip (server only, drives the sample trains)
//
// Usage: node scripts/build-network.mjs <unzipped-gtfs-folder> <osm-rail.json>
// See README.md, "Refreshing the timetable".
import { createReadStream, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createInterface } from "node:readline";
import { toModel, toLngLat } from "../lib/geo.ts";
import { serviceHours } from "./hours.mjs";

const [gtfs, osmFile] = process.argv.slice(2);
if (!gtfs || !osmFile) throw new Error("Usage: build-network.mjs <gtfs folder> <osm rail json>");

const LINES = ["Red", "Blue", "Brn", "G", "Org", "P", "Pink", "Y"];
const STRIPE_ORDER = ["Brn", "P", "Red", "Org", "Pink", "G", "Blue", "Y"];
const STEP = 10; // metres between track samples

// ---------- reading ----------
function splitCsv(line) {
  const out = [];
  let cur = "", quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { out.push(cur); cur = ""; }
    else if (ch !== "\r") cur += ch;
  }
  out.push(cur);
  return out;
}
async function readCsv(name, keep) {
  const rl = createInterface({ input: createReadStream(`${gtfs}/${name}.txt`) });
  let head; const rows = [];
  for await (const raw of rl) {
    if (!head) { head = splitCsv(raw.replace(/^\uFEFF/, "")); continue; }
    if (!raw || (keep && !keep(raw.slice(0, raw.indexOf(","))))) continue;
    const v = splitCsv(raw);
    rows.push(Object.fromEntries(head.map((h, i) => [h, v[i]])));
  }
  return rows;
}
const secs = (t) => { const [h, m, s] = t.split(":").map(Number); return h * 3600 + m * 60 + s; };

const trips = new Map((await readCsv("trips", (id) => LINES.includes(id))).map((t) => [t.trip_id, t]));
const shapeIds = new Set([...trips.values()].map((t) => t.shape_id));
const stopRow = new Map((await readCsv("stops")).map((s) => [s.stop_id, s]));
const shapes = new Map();
for (const r of await readCsv("shapes", (id) => shapeIds.has(id))) {
  if (!shapes.has(r.shape_id)) shapes.set(r.shape_id, []);
  shapes.get(r.shape_id).push({ seq: +r.shape_pt_sequence, d: +r.shape_dist_traveled, p: toModel(+r.shape_pt_lon, +r.shape_pt_lat) });
}
for (const s of shapes.values()) s.sort((a, b) => a.seq - b.seq);
const tripStops = new Map();
for (const r of await readCsv("stop_times", (id) => trips.has(id))) {
  if (!tripStops.has(r.trip_id)) tripStops.set(r.trip_id, []);
  tripStops.get(r.trip_id).push({ seq: +r.stop_sequence, stop: r.stop_id, t: secs(r.departure_time), head: r.stop_headsign, d: +r.shape_dist_traveled });
}
for (const l of tripStops.values()) l.sort((a, b) => a.seq - b.seq);

// ---------- patterns: one per distinct route, short trips folded into the longer ones ----------
const byShape = new Map();
for (const [id, t] of trips) {
  if (!byShape.has(t.shape_id)) byShape.set(t.shape_id, []);
  byShape.get(t.shape_id).push(id);
}
const candidates = [...byShape].map(([shape, ids]) => {
  const longest = ids.reduce((a, b) => (tripStops.get(b).length > tripStops.get(a).length ? b : a));
  return { shape, ids, line: trips.get(ids[0]).route_id, stops: tripStops.get(longest) };
}).sort((a, b) => b.stops.length - a.stops.length);

const patterns = [], partOf = new Map(); // shape -> { pattern index, first stop offset }
for (const c of candidates) {
  const seq = c.stops.map((s) => s.stop);
  let host = -1, at = -1;
  patterns.forEach((p, i) => {
    if (host >= 0 || p.line !== c.line) return;
    const full = p.stops.map((s) => s.stop);
    for (let k = 0; k + seq.length <= full.length; k++)
      if (seq.every((s, j) => s === full[k + j])) { host = i; at = k; return; }
  });
  // Linden-Howard locals stay separate from the all-the-way Purple Express: different trains, different ends.
  if (host >= 0 && c.line !== "P") partOf.set(c.shape, { pattern: host, offset: at });
  else { partOf.set(c.shape, { pattern: patterns.length, offset: 0 }); patterns.push(c); }
}
console.log(patterns.map((p) => `${p.line}:${p.shape}:${p.stops.length} stops`).join("\n"));

// ---------- OpenStreetMap rails, for accuracy and for height ----------
const CELL = 50, grid = new Map();
const key = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
for (const w of JSON.parse(readFileSync(osmFile, "utf8")).elements) {
  if (w.type !== "way" || w.tags.service) continue;
  const level = w.tags.tunnel === "yes" ? -1 : w.tags.bridge ? 1 : 0;
  const pts = w.geometry.map((g) => toModel(g.lon, g.lat));
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const seg = { a, b, level }, n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 20);
    const cells = new Set();
    for (let k = 0; k <= n; k++) cells.add(key(a[0] + ((b[0] - a[0]) * k) / (n || 1), a[1] + ((b[1] - a[1]) * k) / (n || 1)));
    for (const c of cells) { if (!grid.has(c)) grid.set(c, []); grid.get(c).push(seg); }
  }
}
function nearestRail(p, dir, line) {
  const canTunnel = line === "Red" || line === "Blue"; // the only two lines with subways
  let best = null, bd = 90;
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++)
    for (const s of grid.get(key(p[0] + i * CELL, p[1] + j * CELL)) ?? []) {
      if (s.level < 0 && !canTunnel) continue;
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], len = Math.hypot(dx, dy) || 1;
      if (Math.abs((dx * dir[0] + dy * dir[1]) / len) < 0.8) continue;
      const u = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / (len * len)));
      const q = [s.a[0] + u * dx, s.a[1] + u * dy], real = Math.hypot(q[0] - p[0], q[1] - p[1]);
      // Blue runs directly beneath the elevated on Lake Street, so a nearby tunnel wins for subway lines.
      const d = s.level < 0 && real < 25 ? real - 25 : real;
      if (d < bd) { bd = d; best = { q, level: s.level, d: real }; }
    }
  return best;
}

// ---------- geometry helpers ----------
function blur(arr, sigma) { // gaussian along the track; sigma in samples; ends are held
  const r = Math.ceil(sigma * 2.5), w = [];
  for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  return arr.map((_, i) => {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) { const j = Math.max(0, Math.min(arr.length - 1, i + k)); s += arr[j] * w[k + r]; n += w[k + r]; }
    return s / n;
  });
}
const smoothPts = (pts, sigma) => {
  const x = blur(pts.map((p) => p[0]), sigma), y = blur(pts.map((p) => p[1]), sigma);
  return pts.map((p, i) => { const f = Math.min(1, Math.min(i, pts.length - 1 - i) / 4); return [p[0] + (x[i] - p[0]) * f, p[1] + (y[i] - p[1]) * f]; });
};
function resample(pts, marks) { // marks: positions (index+fraction) to carry over
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum.at(-1), n = Math.max(1, Math.round(total / STEP)), out = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const d = (total * i) / n;
    while (k < pts.length - 2 && cum[k + 1] < d) k++;
    const u = (d - cum[k]) / (cum[k + 1] - cum[k] || 1);
    out.push([pts[k][0] + (pts[k + 1][0] - pts[k][0]) * u, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * u]);
  }
  const at = marks?.map((m) => { const i = Math.min(Math.floor(m), pts.length - 2); return ((cum[i] + (cum[i + 1] - cum[i]) * (m - i)) / total) * n; });
  return { pts: out, marks: at };
}
const dirAt = (pts, i) => {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};

for (const p of patterns) {
  const raw = shapes.get(p.shape).filter((s, i, a) => i === 0 || s.p[0] !== a[i - 1].p[0] || s.p[1] !== a[i - 1].p[1]);
  const marks = p.stops.map((s) => {
    let i = raw.findIndex((r) => r.d >= s.d);
    if (i <= 0) return i < 0 ? raw.length - 1 : 0;
    return i - 1 + (s.d - raw[i - 1].d) / (raw[i].d - raw[i - 1].d || 1);
  });
  let r = resample(raw.map((s) => s.p), marks);
  const off = r.pts.map((q, i) => { const n = nearestRail(q, dirAt(r.pts, i), p.line); return n ? [n.q[0] - q[0], n.q[1] - q[1], n.level, n.d] : [0, 0, 0, 0]; });
  const ox = blur(off.map((o) => o[0]), 5), oy = blur(off.map((o) => o[1]), 5);
  p.worstFix = Math.max(...off.map((o) => o[3]));
  p.pts = r.pts.map((q, i) => [q[0] + ox[i], q[1] + oy[i]]);
  p.marks = r.marks;
  // Ignore short dips and humps (street underpasses): keep whichever level wins within 150 m.
  p.level = off.map((_, i) => {
    const c = { "-1": 0, 0: 0, 1: 0 };
    for (let k = -15; k <= 15; k++) c[off[Math.max(0, Math.min(off.length - 1, i + k))][2]]++;
    return +Object.entries(c).sort((a, b) => b[1] - a[1])[0][0];
  });
}

// ---------- merge lines that share a structure onto one centre line ----------
function neighbours() {
  const g = new Map();
  patterns.forEach((p, pi) => p.pts.forEach((q, i) => {
    const k = key(q[0], q[1]); if (!g.has(k)) g.set(k, []); g.get(k).push([pi, i]);
  }));
  const dirs = patterns.map((p) => p.pts.map((_, i) => dirAt(p.pts, i)));
  return (pi, i, radius) => {
    const q = patterns[pi].pts[i], d = dirs[pi][i], under = patterns[pi].level[i] < 0, best = new Map();
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++)
      for (const [pj, j] of g.get(key(q[0] + a * CELL, q[1] + b * CELL)) ?? []) {
        if (pj === pi && Math.abs(i - j) < 30) continue;
        const o = patterns[pj], dd = dirs[pj][j], dot = dd[0] * d[0] + dd[1] * d[1];
        if (Math.abs(dot) < 0.88 || o.level[j] < 0 !== under) continue;
        // sideways distance only, so sample spacing does not matter
        const rx = o.pts[j][0] - q[0], ry = o.pts[j][1] - q[1];
        const side = -rx * d[1] + ry * d[0], along = rx * d[0] + ry * d[1];
        if (Math.abs(along) > 8 || Math.abs(side) > radius) continue;
        const k = `${pj}${dot > 0 ? "+" : "-"}`;
        if (!best.has(k) || Math.abs(side) < Math.abs(best.get(k).side)) best.set(k, { side, pj, j, dot });
      }
    return { list: [...best.values()], d };
  };
}
for (let round = 0; round < 3; round++) {
  const near = neighbours();
  const next = patterns.map((p, pi) => {
    const shift = p.pts.map((_, i) => {
      const { list } = near(pi, i, 24); let s = 0, w = 1;
      for (const n of list) { const k = Math.min(1, Math.max(0, (24 - Math.abs(n.side)) / 10)); s += n.side * k; w += k; }
      return s / w;
    });
    const sm = blur(shift, 4);
    return p.pts.map((q, i) => { const d = dirAt(p.pts, i); return [q[0] - d[1] * sm[i], q[1] + d[0] * sm[i]]; });
  });
  patterns.forEach((p, i) => (p.pts = smoothPts(next[i], 1.1)));
}
for (const p of patterns) {
  const r = resample(p.pts, p.marks), n = p.pts.length - 1, m = r.pts.length - 1;
  p.level = r.pts.map((_, i) => p.level[Math.round((i / m) * n)]);
  p.pts = r.pts; p.marks = r.marks;
}

// ---------- who shares the track here, and where each colour stripe goes ----------
{
  const near = neighbours();
  patterns.forEach((p, pi) => {
    const slot = [], count = [], wide = [], dup = [], lead = [];
    p.pts.forEach((_, i) => {
      const { list, d } = near(pi, i, 14);
      const lines = new Map([[p.line, d]]);
      for (const n of list) { const l = patterns[n.pj].line; if (!lines.has(l)) lines.set(l, dirAt(patterns[n.pj].pts, n.j)); }
      const order = STRIPE_ORDER.filter((l) => lines.has(l));
      // Left and right are measured from a compass-fixed direction so every line agrees on them,
      // except around the Loop, where "outwards from the centre" is the only consistent choice.
      const q = p.pts[i], inLoop = Math.abs(q[0]) < 420 && q[1] > -620 && q[1] < 520;
      const out = inLoop ? [q[0] - 0, q[1] - -55] : [1, 0.35];
      const right = [d[1], -d[0]], sign = right[0] * out[0] + right[1] * out[1] >= 0 ? 1 : -1;
      slot.push(sign * (order.indexOf(p.line) - (order.length - 1) / 2));
      count.push(order.length);
      lead.push(order[0] === p.line ? 1 : 0); // this line draws the shared steel deck
      wide.push(lines.has("Red") && (lines.has("Brn") || lines.has("P")) ? 1 : 0);
      // Already painted by an earlier pass of the same line?
      dup.push(list.some((n) => patterns[n.pj].line === p.line && (n.pj < pi || (n.pj === pi && n.j < i))) ? 1 : 0);
    });
    p.slot = blur(slot, 4); p.count = blur(count, 4); p.wide = blur(wide, 5); p.dup = dup; p.lead = lead;
    p.elev = blur(p.level.map((l) => (l > 0 ? 7.5 : l < 0 ? 0 : 1)), 6);
  });
}

// ---------- stations ----------
const parentOf = (id) => stopRow.get(id).parent_station;
const stationIds = [...new Set(patterns.flatMap((p) => p.stops.map((s) => parentOf(s.stop))))];
const clean = (n) => n.replace(/\s*\((?!Subway).*?\)\s*$/, "").replace("Harold Washington Library-State/Van Buren", "Harold Washington Library").replace(/ Transit Center$/, "");
const stations = stationIds.map((id) => {
  const s = stopRow.get(id), hits = [], lines = new Set();
  for (const p of patterns) p.stops.forEach((st, i) => {
    if (parentOf(st.stop) !== id) return;
    const k = Math.round(p.marks[i]); lines.add(p.line);
    hits.push({ q: p.pts[k], e: p.elev[k], under: p.level[k] < 0, d: dirAt(p.pts, k), wide: p.wide[k] });
  });
  const surface = hits.filter((h) => !h.under), use = surface.length ? surface : hits;
  const avg = (f) => use.reduce((a, h) => a + f(h), 0) / use.length;
  const first = use[0];
  return {
    id, name: clean(s.stop_name), lines: LINES.filter((l) => lines.has(l)),
    x: +avg((h) => h.q[0]).toFixed(1), y: +avg((h) => h.q[1]).toFixed(1), z: +avg((h) => h.e).toFixed(1),
    a: +Math.atan2(first.d[1], first.d[0]).toFixed(3), under: surface.length ? 0 : 1, wide: +avg((h) => h.wide).toFixed(2),
    step: s.wheelchair_boarding === "1" ? 1 : 0,
  };
}).sort((a, b) => a.name.localeCompare(b.name));
const sIndex = new Map(stations.map((s, i) => [s.id, i]));

const walk = new Set();
for (const r of await readCsv("transfers")) {
  const a = sIndex.get(stopRow.get(r.from_stop_id)?.parent_station), b = sIndex.get(stopRow.get(r.to_stop_id)?.parent_station);
  if (a !== undefined && b !== undefined && a !== b) walk.add([Math.min(a, b), Math.max(a, b)].join("-"));
}

// ---------- calendar and trips ----------
const services = new Set([...trips.values()].map((t) => t.service_id));
const calendar = (await readCsv("calendar")).filter((c) => services.has(c.service_id));
const sid = [...services];
const calOut = sid.map((id) => {
  const c = calendar.find((x) => x.service_id === id);
  return [c.sunday, c.monday, c.tuesday, c.wednesday, c.thursday, c.friday, c.saturday].map(Number);
});
const exceptions = {};
for (const r of await readCsv("calendar_dates")) if (services.has(r.service_id)) (exceptions[r.date] ??= []).push([sid.indexOf(r.service_id), r.exception_type === "1" ? 1 : 0]);

const profiles = [], profIndex = new Map(), tripRows = [];
patterns.forEach((p) => { p.legs = p.stops.map(() => []); p.heads = {}; });
let skipped = 0;
for (const [id, t] of trips) {
  const { pattern, offset } = partOf.get(t.shape_id), p = patterns[pattern], st = tripStops.get(id);
  const first = p.stops.findIndex((s, i) => i >= offset && s.stop === st[0].stop);
  if (first < 0 || !st.every((s, j) => p.stops[first + j]?.stop === s.stop)) { skipped++; continue; }
  const rel = st.map((s, j) => (j ? (s.t - st[j - 1].t) / 30 : 0));
  if (rel.some((v) => v < 0)) { skipped++; continue; }
  rel.forEach((v, j) => j && p.legs[first + j].push(v * 30));
  st.forEach((s, j) => { if (s.head) p.heads[first + j] ??= s.head; });
  const k = `${pattern}|${first}|${rel.join(",")}`;
  if (!profIndex.has(k)) { profIndex.set(k, profiles.length); profiles.push([pattern, first, ...rel.slice(1)]); }
  tripRows.push([profIndex.get(k), sid.indexOf(t.service_id), st[0].t / 30, +t.schd_trip_id % 1000]);
}
tripRows.sort((a, b) => a[2] - b[2]);
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 90);

// Trains per hour of each pattern on a weekday / Saturday / Sunday: used for "normal" gaps and route planning.
const dayKinds = [3, 6, 0];
const freq = patterns.map((_, pi) => dayKinds.map((dow) => {
  const h = Array(24).fill(0);
  for (const [prof, s, t] of tripRows) if (profiles[prof][0] === pi && calOut[s][dow]) {
    const pr = profiles[prof], mid = t * 30 + (pr.slice(2).reduce((a, b) => a + b, 0) * 30) / 2;
    h[Math.floor(mid / 3600) % 24]++;
  }
  return h;
}));

const hours = serviceHours(patterns.map((p) => p.stops.length), { services: calOut, profiles, trips: tripRows });

// ---------- compact output ----------
const d1 = (a) => a.map((v, i) => (i ? v - a[i - 1] : v));
const q = (a, k) => d1(a.map((v) => Math.round(v * k)));
const out = {
  step: STEP,
  stations: stations.map((s) => s),
  walks: [...walk].map((w) => w.split("-").map(Number)),
  holidays: Object.fromEntries(Object.entries(exceptions).map(([d, l]) => [d, l.some(([s, on]) => on && calOut[s][0]) ? 0 : 6])),
  patterns: patterns.map((p, pi) => {
    // Heads hold until they change, so a Loop-bound train turns into a Kimball train part way round.
    let head = p.heads[0] ?? ""; const heads = p.stops.map((_, i) => (head = p.heads[i] ?? head));
    return {
      line: p.line, dest: heads.at(-1) || clean(stopRow.get(parentOf(p.stops.at(-1).stop)).stop_name), n: p.pts.length,
      len: +(p.pts.slice(1).reduce((a, b, i) => a + Math.hypot(b[0] - p.pts[i][0], b[1] - p.pts[i][1]), 0)).toFixed(1),
      x: d1(q(p.pts.map((v) => v[0]), 10)), y: d1(q(p.pts.map((v) => v[1]), 10)),
      z: q(p.elev, 10), slot: q(p.slot, 10), count: q(p.count, 10), wide: q(p.wide, 10),
      under: d1(p.level.map((l) => (l < 0 ? 1 : 0))), dup: d1(p.dup), lead: d1(p.lead),
      stops: p.stops.map((s, i) => [sIndex.get(parentOf(s.stop)), +s.stop, +p.marks[i].toFixed(2), i ? median(p.legs[i]) : 0]),
      loop: heads.includes("Loop") ? heads.lastIndexOf("Loop") : -1,
      freq: freq[pi], hours: hours[pi],
    };
  }),
};
mkdirSync("public", { recursive: true }); mkdirSync("data", { recursive: true });
writeFileSync("public/network.json", JSON.stringify(out));
writeFileSync("data/timetable.json", JSON.stringify({ services: calOut, exceptions, profiles, trips: tripRows, valid: [calendar[0].start_date, calendar[0].end_date] }));
console.log({ stations: stations.length, trips: tripRows.length, skipped, profiles: profiles.length, walks: out.walks.map((w) => w.map((i) => stations[i].name)) });
patterns.forEach((p, i) => console.log(i, p.line, "len", out.patterns[i].len, "fix", p.worstFix.toFixed(0), "under", p.level.filter((l) => l < 0).length * STEP, "elev", p.level.filter((l) => l > 0).length * STEP, "loopIdx", out.patterns[i].loop, out.patterns[i].dest, "maxlines", Math.max(...p.count).toFixed(1)));
