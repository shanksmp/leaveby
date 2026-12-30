// Walking directions, worked out in the browser from small squares of street map, so your position never leaves it.
import { measure, passed, pave, type Side } from "./sidewalk";
import type { Spot } from "./start";

export type Step = { text: string; metres: number; /** Degrees to turn, left is positive. Null for setting off. */ turn: number | null };
export type Walk = { metres: number; minutes: number; /** Metres east and north of the Loop. */ line: [number, number][]; steps: Step[]; /** Marked crossings along the way. */ cross?: [number, number][][]; /** It ends at a mapped way into the station. */ door?: boolean };
/** Marked crossings, end to end, and ways into stations. */
export type Kerbs = { cross: [number, number][][]; doors: [number, number][] };
/** A walk along the middle of the street, and the street under each stretch of its line. */
export type Rough = Walk & { names: string[] };
type Square = { n: string[]; e: number[][] };
type Index = { tiles: string[]; doors: Record<string, [number, number][]> };

const SIDE = 1000, UNIT = 2, MARGIN = 500; // must match scripts/build-walk.mjs
const PACE = 80, PLATFORM = 1; // as in start.ts

/** Garage ramps and the roads under Wacker and Columbus are on the street map, but they're for cars: only when there is no other way. */
export const forCars = (name: string) => /garage|\blower (wacker|columbus)\b/i.test(name);
/** How much longer a stretch feels than it is. Nameless cut-throughs and the Pedway, which closes, must save a real distance to be worth explaining. */
const feels = (name: string) => (forCars(name) ? 8 : !name || /pedway/i.test(name) ? 1.4 : 1);
const CORNER = 12; // metres: of two equal ways, the one with fewer turns

type Edge = { to: string; len: number; name: string; pts: [number, number][] };
export class Streets {
  readonly links = new Map<string, Edge[]>();
  private list: { name: string; pts: [number, number][] }[] = [];
  add(s: Square) {
    for (const f of s.e) {
      const pts: [number, number][] = []; let x = 0, y = 0;
      for (let i = 1; i < f.length; i += 2) { x += f[i]; y += f[i + 1]; pts.push([x / UNIT, y / UNIT]); }
      this.join(pts, s.n[f[0]]); this.list.push({ name: s.n[f[0]], pts });
    }
  }
  private join(pts: [number, number][], name: string) {
    const a = key(pts[0]), b = key(pts[pts.length - 1]), len = length(pts);
    this.link(a, { to: b, len, name, pts }); this.link(b, { to: a, len, name, pts: [...pts].reverse() });
  }
  private link(a: string, e: Edge) { const l = this.links.get(a); if (l) l.push(e); else this.links.set(a, [e]); }

  private nearest(here: [number, number]) {
    let best = Infinity, least = Infinity, on: { pts: [number, number][]; name: string; i: number; p: [number, number] } | null = null;
    for (const e of this.list) for (let i = 1; i < e.pts.length; i++) {
      const [a, b] = [e.pts[i - 1], e.pts[i]], dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((here[0] - a[0]) * dx + (here[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const p: [number, number] = [a[0] + u * dx, a[1] + u * dy], d = Math.hypot(p[0] - here[0], p[1] - here[1]), felt = d + (forCars(e.name) ? 100 : 0);
      if (felt < least) { least = felt; best = d; on = { pts: e.pts, name: e.name, i, p }; }
    }
    return on && best <= 400 ? { ...on, best } : null;
  }
  /** Puts a point on the nearest street, so walks can end at an address as well as at a station's doors. */
  pin(spot: Spot): [number, number][] {
    const on = this.nearest([spot.x, spot.y]); if (!on) return [];
    const p: [number, number] = [Math.round(on.p[0] * UNIT) / UNIT, Math.round(on.p[1] * UNIT) / UNIT], halves = [[...on.pts.slice(0, on.i), p], [p, ...on.pts.slice(on.i)]];
    this.list = this.list.filter((e) => e.pts !== on.pts);
    for (const pts of halves) { this.join(pts, on.name); this.list.push({ name: on.name, pts }); }
    return [[p[0] * UNIT, p[1] * UNIT]];
  }

  /** Shortest walk from `spot` to each set of doors, or with `back`, from the doors to `spot`. */
  ways(spot: Spot, targets: Record<string, [number, number][]>, back = false): Record<string, Rough> {
    const here: [number, number] = [spot.x, spot.y], on = this.nearest(here);
    if (!on) return {};
    // Two ways to set off: each end of the stretch we're standing on.
    const { pts, i, p, name, best } = on, starts = [[p, ...pts.slice(i)], [p, ...pts.slice(0, i).reverse()]] as [number, number][][];
    const cost = new Map<string, number>(), real = new Map<string, number>(), from = new Map<string, { prev: string | null; e: Edge }>(), heap = new Heap();
    for (const s of starts) { const to = key(s[s.length - 1]), len = length(s), c = len * feels(name); if (c < (cost.get(to) ?? Infinity)) { cost.set(to, c); real.set(to, len); from.set(to, { prev: null, e: { to, len, name, pts: s } }); heap.push(c, to); } }
    const want = new Map<string, string[]>(); for (const [id, doors] of Object.entries(targets)) for (const d of doors) { const k = key([d[0] / UNIT, d[1] / UNIT]); want.set(k, [...(want.get(k) ?? []), id]); }
    const out: Record<string, Rough> = {}, left = new Set(Object.keys(targets)), done = new Set<string>();
    while (left.size) {
      const top = heap.pop(); if (!top) break; const [c, k] = top; if (done.has(k)) continue; done.add(k);
      for (const id of want.get(k) ?? []) if (left.delete(id)) {
        const edges: Edge[] = []; for (let at: string | null = k; at;) { const f: { prev: string | null; e: Edge } = from.get(at)!; edges.unshift(f.e); at = f.prev; }
        const metres = real.get(k)! + best;
        const names = edges.flatMap((e, n) => e.pts.slice(n ? 1 : 0).map(() => e.name));
        const line = [here, ...edges.flatMap((e, n) => (n ? e.pts.slice(1) : e.pts))], turned = back ? edges.reverse().map((e) => ({ ...e, pts: [...e.pts].reverse() })) : edges;
        out[id] = { metres: Math.round(metres), minutes: Math.ceil(metres / PACE) + PLATFORM, line: back ? line.reverse() : line, steps: steps(turned), names: back ? names.reverse() : names };
      }
      for (const e of this.links.get(k) ?? []) { if (done.has(e.to)) continue; const was = from.get(k)!.e.name, t = c + e.len * feels(e.name) + (was && e.name && was !== e.name ? CORNER : 0); if (t < (cost.get(e.to) ?? Infinity)) { cost.set(e.to, t); real.set(e.to, real.get(k)! + e.len); from.set(e.to, { prev: k, e }); heap.push(t, e.to); } }
    }
    return out;
  }
}
const key = (p: [number, number]) => `${Math.round(p[0] * UNIT)},${Math.round(p[1] * UNIT)}`;
const length = (p: [number, number][]) => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return s; };

class Heap {
  private h: [number, string][] = [];
  push(c: number, k: string) { const h = this.h; let i = h.push([c, k]) - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } }
  pop() { const h = this.h, top = h[0], last = h.pop(); if (h.length && last) { h[0] = last; for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h.length && h[l][0] < h[m][0]) m = l; if (r < h.length && h[r][0] < h[m][0]) m = r; if (m === i) break; [h[m], h[i]] = [h[i], h[m]]; i = m; } } return top; }
}

const COMPASS = ["east", "northeast", "north", "northwest", "west", "southwest", "south", "southeast"];
const bearing = (p: [number, number][], end: boolean) => { // over the first or last 40 m, so a kink at the corner doesn't matter
  const q = end ? [...p].reverse() : p; let far = q[q.length - 1]; for (let i = 1, s = 0; i < q.length; i++) { s += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); if (s > 40) { far = q[i]; break; } }
  const a = Math.atan2(far[1] - q[0][1], far[0] - q[0][0]); return end ? a + Math.PI : a;
};
/** The turn between two bearings, in degrees with left positive, and how to say it. */
const turning = (was: number, go: number) => {
  const a = go - was, turn = Math.atan2(Math.sin(a), Math.cos(a)) * 180 / Math.PI, size = Math.abs(turn);
  return { turn: Math.round(turn), how: size < 30 ? "Go straight" : size > 150 ? "Turn back" : `${size < 55 ? "Bear" : "Turn"} ${turn > 0 ? "left" : "right"}` };
};
/** One instruction per street. Nameless scraps shorter than a crossing are folded into the street before them. */
function steps(edges: Edge[]): Step[] {
  const runs: { name: string; pts: [number, number][]; len: number }[] = [];
  for (const e of edges) {
    if (!e.len) continue; const r = runs[runs.length - 1];
    if (r && (r.name === e.name || (!e.name && e.len < 40))) { r.pts = [...r.pts, ...e.pts.slice(1)]; r.len += e.len; }
    else if (r && !r.name && r.len < 40 && runs.length === 1) { r.name = e.name; r.pts = [...r.pts, ...e.pts.slice(1)]; r.len += e.len; }
    else runs.push({ name: e.name, pts: e.pts, len: e.len });
  }
  // Crossing a road is not a turn: a short hop between two stretches of one street belongs to it, and other hops to whatever comes next.
  const absorb = (i: number, n: number) => { const part = runs.slice(i, i + n), last = part[n - 1]; runs.splice(i, n, { name: last.name, pts: part.flatMap((r, k) => (k ? r.pts.slice(1) : r.pts)), len: part.reduce((s, r) => s + r.len, 0) }); };
  for (let i = 1; i < runs.length - 1;) if (runs[i].len < 25 && runs[i - 1].name === runs[i + 1].name) { absorb(i - 1, 3); i = Math.max(1, i - 1); } else i++;
  for (let i = 0; i < runs.length - 1;) if (runs[i].len < 15) { absorb(i, 2); if (i && runs[i - 1].name === runs[i].name) absorb(--i, 2); } else i++;
  return runs.map((r, i) => {
    const go = bearing(r.pts, false), metres = Math.round(r.len), way = COMPASS[((Math.round(go / (Math.PI / 4)) % 8) + 8) % 8], next = runs[i + 1]?.name;
    if (!i) return { text: `Head ${way} on ${r.name || "the footpath"}${next && next !== r.name ? ` toward ${next}` : ""}`, metres, turn: null };
    const { turn, how } = turning(bearing(runs[i - 1].pts, true), go);
    return { text: r.name ? `${how} onto ${r.name}` : `${how} and take the footpath ${way}`, metres, turn };
  });
}

// ---------- loading only the squares a walk could cross ----------
export type Loader = (file: string) => Promise<unknown>;
const web: Loader = async (file) => { const r = await fetch(`/walk/${file}`, { signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(`walk ${r.status}`); return r.json(); };
let index: Promise<Index> | null = null; const squares = new Map<string, Promise<Square>>();

/** The way on foot to each station or address that can be reached, or with `back`, from each of them. Throws if the street map can't be loaded. */
export async function walks(spot: Spot, stations: { id: string; x: number; y: number }[], load: Loader = web, back = false): Promise<Record<string, Walk>> {
  if (!stations.length) return {};
  index ??= (load("index.json") as Promise<Index>).catch((e) => { index = null; throw e; });
  const { tiles, doors } = await index, have = new Set(tiles), xs = [spot.x, ...stations.map((s) => s.x)], ys = [spot.y, ...stations.map((s) => s.y)], need: string[] = [];
  for (let x = Math.floor((Math.min(...xs) - MARGIN) / SIDE); x <= Math.floor((Math.max(...xs) + MARGIN) / SIDE); x++)
    for (let y = Math.floor((Math.min(...ys) - MARGIN) / SIDE); y <= Math.floor((Math.max(...ys) + MARGIN) / SIDE); y++) if (have.has(`${x}_${y}`)) need.push(`${x}_${y}`);
  const got = await Promise.all(need.map((k) => { let p = squares.get(k); if (!p) { p = (load(`${k}.json`) as Promise<Square>).catch((e) => { squares.delete(k); throw e; }); squares.set(k, p); } return p; }));
  const streets = new Streets(); got.forEach((s) => streets.add(s));
  const rough = streets.ways(spot, Object.fromEntries(stations.map((s) => [s.id, doors[s.id] ?? streets.pin(s)])), back), kerbs = await sides(Object.values(rough), load);
  return Object.fromEntries(stations.flatMap((s) => (rough[s.id] ? [[s.id, beside(rough[s.id], kerbs, s, !doors[s.id], back)]] : [])));
}

// ---------- onto the sidewalk ----------
type Sides = { squares: Side[]; gates: Record<string, number[][]> };
let sideIndex: Promise<{ tiles: string[]; gates: Sides["gates"] }> | null = null; const sideSquares = new Map<string, Promise<Side>>();
/** The sidewalks along these walks. Null if they can't be loaded: the walks still stand, along the street. */
async function sides(walks: Walk[], load: Loader): Promise<Sides | null> {
  try {
    sideIndex ??= (load("side/index.json") as Promise<{ tiles: string[]; gates: Sides["gates"] }>).catch((e) => { sideIndex = null; throw e; });
    const { tiles, gates } = await sideIndex, have = new Set(tiles), need = new Set<string>();
    for (const { line } of walks) for (const [i, p] of line.entries()) { const q = line[i - 1] ?? p, n = Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 200) || 1; for (let k = 0; k <= n; k++) for (const dx of [-40, 40]) for (const dy of [-40, 40]) need.add(`${Math.floor((q[0] + ((p[0] - q[0]) * k) / n + dx) / SIDE)}_${Math.floor((q[1] + ((p[1] - q[1]) * k) / n + dy) / SIDE)}`); }
    const squares = await Promise.all([...need].filter((k) => have.has(k)).map((k) => { let p = sideSquares.get(k); if (!p) { p = (load(`side/${k}.json`) as Promise<Side>).catch((e) => { sideSquares.delete(k); throw e; }); sideSquares.set(k, p); } return p; }));
    return { squares, gates };
  } catch { return null; }
}
/** The walk along the side of the street. The directions stay the same, and each turn moves to the corner you'd turn at. */
function beside({ names, ...walk }: Rough, kerbs: Sides | null, target: { id: string; x: number; y: number }, address: boolean, back: boolean): Walk {
  if (!kerbs) return walk;
  const out = back ? [...walk.line].reverse() : walk.line, end = out[out.length - 1], doors = kerbs.gates[target.id]?.filter((g) => Math.hypot(g[0] / UNIT - end[0], g[1] / UNIT - end[1]) < 1).map((g): [number, number] => [g[2] / UNIT, g[3] / UNIT]) ?? [];
  const got = pave(out, back ? [...names].reverse() : names, kerbs.squares, address ? [[target.x, target.y]] : doors); if (!got) return walk;
  const line = back ? got.line.reverse() : got.line, metres = measure(line), turns: [number, number][] = [];
  let s = 0, i = 0; const all = walk.steps.slice(0, -1).reduce<number[]>((a, x) => [...a, (a[a.length - 1] ?? 0) + x.metres], []), scale = measure(walk.line) / (walk.steps.reduce((n, x) => n + x.metres, 0) || 1);
  // The steps leave out the few metres from where you are to the street.
  for (let k = 1; k < walk.line.length && i < all.length; k++) { const a = walk.line[k - 1], b = walk.line[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]); while (i < all.length && all[i] * scale <= s + L + 0.01) { const u = L ? (all[i] * scale - s) / L : 0; turns.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]); i++; } s += L; }
  const marks = [0, ...passed(line, turns), metres];
  return { ...walk, line, metres: Math.round(metres), minutes: Math.ceil(metres / PACE) + PLATFORM, cross: got.cross, door: !address && doors.length > 0, steps: atCorners(walk.steps, marks, line) };
}
/** The walk's steps, each starting at its mark along `line`. A street you now only cross is no longer a turn: the next one is called from where you were heading. */
function atCorners(steps: Step[], marks: number[], line: [number, number][]): Step[] {
  const part = (a: number, b: number): [number, number][] => { const out: [number, number][] = []; let s = 0; for (let i = 1; i < line.length; i++) { const [p, q] = [line[i - 1], line[i]], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L && s + L > a && s < b) { const at = (m: number): [number, number] => { const u = Math.max(0, Math.min(1, (m - s) / L)); return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]; }; if (!out.length) out.push(at(a)); out.push(at(b)); } s += L; } return out; };
  const kept = steps.map((x, i) => ({ x, from: marks[i] })).filter((k, i) => i === 0 || i === steps.length - 1 || marks[i + 1] - marks[i] >= 25);
  return kept.map((k, i) => {
    const to = kept[i + 1]?.from ?? marks[marks.length - 1], metres = Math.round(to - k.from), n = steps.indexOf(k.x); if (!i || kept[i - 1].x === steps[n - 1]) return { ...k.x, metres };
    const corner = marks[steps.indexOf(kept[i - 1].x) + 1], before = part(kept[i - 1].from, corner), after = part(k.from, to); if (before.length < 2 || after.length < 2) return { ...k.x, metres };
    const { turn, how } = turning(bearing(before, true), bearing(after, false)); return { text: k.x.text.replace(/^(Go straight|Turn back|(Bear|Turn) (left|right))/, how), metres, turn };
  });
}
