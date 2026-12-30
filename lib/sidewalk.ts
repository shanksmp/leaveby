// Moves a walk from the middle of the street, where the street map has it, onto the sidewalks and crossings beside it.
type XY = [number, number];
export type Side = { f: string[]; e: number[][] };
const UNIT = 2, PIECE = 12, WIDTH = 24; // metres: how finely ways are cut up, and how far a sidewalk can be from the middle of its street
const num = (x: number, y: number) => (Math.round(x * UNIT) + 131072) * 262144 + Math.round(y * UNIT) + 131072;
const cell = (x: number, y: number) => (Math.floor(x / 32) + 4096) * 8192 + Math.floor(y / 32) + 4096;
const far = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const measure = (l: XY[]) => { let s = 0; for (let i = 1; i < l.length; i++) s += far(l[i - 1], l[i]); return s; };

type Way = { kind: number; pts: XY[]; cells: number[] };
const cut = new WeakMap<Side, Way[]>(); // each square is only worked out once
function waysOf(s: Side): Way[] {
  let w = cut.get(s); if (w) return w;
  w = s.e.map((f) => {
    const pts: XY[] = []; let x = 0, y = 0;
    for (let i = 1; i < f.length; i += 2) {
      const a: XY = [x / UNIT, y / UNIT]; x += f[i]; y += f[i + 1]; const b: XY = [x / UNIT, y / UNIT];
      const n = i > 1 ? Math.ceil(far(a, b) / PIECE) : 1; for (let k = 1; k <= n; k++) pts.push(k === n ? b : [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    return { kind: f[0], pts, cells: [...new Set(pts.map((p) => cell(p[0], p[1])))] };
  });
  cut.set(s, w); return w;
}

/**
 * The same walk along the side of the street. `names`: the street under each stretch of `line`. `gates`: where it could really end, such as a station's stairs.
 * Also gives the marked crossings nearby. Where no sidewalk is mapped it stays on the street. Null if there is nothing better to offer.
 */
export function pave(line: XY[], names: string[], squares: Side[], gates: XY[]): { line: XY[]; cross: XY[][] } | null {
  const only = new Set(squares.flatMap((s) => s.f)), spots: { p: XY; foot: boolean }[] = [{ p: line[0], foot: true }];
  const at = new Map<number, XY>(), links = new Map<number, { to: number; cost: number }[]>();
  const link = (a: number, b: number, cost: number) => { for (const [p, q] of [[a, b], [b, a]]) { const l = links.get(p); if (l) l.push({ to: q, cost }); else links.set(p, [{ to: q, cost }]); } };
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], L = far(a, b), n = Math.ceil(L / PIECE) || 1, foot = !names[i - 1] || only.has(names[i - 1]);
    if (foot) spots[spots.length - 1].foot = true;
    for (let k = 1; k <= n; k++) { spots.push({ p: k === n ? b : [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], foot }); link(-spots.length + 1, -spots.length, (L / n) * (foot ? 1 : 3)); }
  }
  spots.forEach((s, i) => at.set(-i - 1, s.p));
  const wide = new Set<number>(); for (const { p } of [...spots, ...gates.map((p) => ({ p }))]) for (const dx of [-32, 0, 32]) for (const dy of [-32, 0, 32]) wide.add(cell(p[0] + dx, p[1] + dy));
  const cross: XY[][] = [], grid = new Map<number, number[]>(), seen = new Set<string>();
  for (const s of squares) for (const w of waysOf(s)) {
    if (!w.cells.some((c) => wide.has(c))) continue;
    const ids = w.pts.map((p) => num(p[0], p[1])), id = `${ids[0]} ${ids[1]} ${ids.length}`; if (seen.has(id)) continue; seen.add(id); // a way over the edge of a square is in both
    ids.forEach((k, i) => { if (!at.has(k)) { const p = w.pts[i], c = cell(p[0], p[1]), g = grid.get(c); at.set(k, p); if (g) g.push(k); else grid.set(c, [k]); } if (i) link(ids[i - 1], k, far(w.pts[i - 1], w.pts[i]) + (w.kind && i === 1 ? 10 : 0)); });
    if (w.kind === 1) cross.push([w.pts[0], w.pts[w.pts.length - 1]]);
  }
  if (!grid.size) return null;
  const around = (p: XY, reach: number, most: number) => {
    const got: { k: number; d: number }[] = [];
    for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (const k of grid.get(cell(p[0] + x * 32, p[1] + y * 32)) ?? []) { const d = far(at.get(k)!, p); if (d <= reach) got.push({ k, d }); }
    return got.sort((a, b) => a.d - b.d).slice(0, most);
  };
  // Stepping between the street and its sidewalk costs enough that nobody is sent across mid-block to save a few steps.
  spots.forEach((s, i) => { const edge = i === 0; for (const { k, d } of around(s.p, edge ? 32 : s.foot ? 14 : WIDTH, edge ? 6 : 4)) link(-i - 1, k, edge ? d * 1.2 : s.foot ? 3 + d * 1.5 : 25 + d * 2.5); });
  const last = -spots.length, ways = gates.filter((g) => far(g, spots[spots.length - 1].p) < 60);
  const doors = ways.map((g, i) => { const k = 2 ** 40 + i; at.set(k, g); const near = around(g, 32, 6); for (const n of near) link(k, n.k, n.d * 1.2); link(k, last, far(g, spots[spots.length - 1].p) * 2); return k; });
  if (!doors.length) doors.push(last);
  const goal = new Set(doors), cost = new Map<number, number>([[-1, 0]]), from = new Map<number, number>(), done = new Set<number>(), heap = new Queue(); heap.push(0, -1);
  let end: number | null = null;
  for (let top = heap.pop(); top; top = heap.pop()) {
    const [c, k] = top; if (done.has(k)) continue; done.add(k); if (goal.has(k)) { end = k; break; }
    for (const { to, cost: more } of links.get(k) ?? []) { const t = c + more; if (!done.has(to) && t < (cost.get(to) ?? Infinity)) { cost.set(to, t); from.set(to, k); heap.push(t, to); } }
  }
  if (end === null) return null;
  const path: XY[] = []; for (let k: number | undefined = end; k !== undefined; k = from.get(k)) path.unshift(at.get(k)!);
  const tidy = path.filter((p, i) => { if (!i || i === path.length - 1) return true; const a = path[i - 1], b = path[i + 1], L = far(a, b); return !L || Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / L > 0.3; });
  return measure(tidy) > measure(line) * 1.35 + 60 ? null : { line: tidy, cross };
}

/** Where along `line` each of these points is passed, in order. */
export function passed(line: XY[], points: XY[]): number[] {
  let from = 0; const out: number[] = [];
  for (const p of points) {
    let best = Infinity, s = from, total = 0;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]], L = far(a, b), u = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (L * L || 1))), here = total + u * L;
      const d = Math.hypot(a[0] + u * (b[0] - a[0]) - p[0], a[1] + u * (b[1] - a[1]) - p[1]) + (here - from) * 0.02; if (here >= from && d < best) { best = d; s = here; }
      total += L;
    }
    out.push(from = s);
  }
  return out;
}

class Queue {
  private c: number[] = []; private k: number[] = [];
  push(c: number, k: number) { let i = this.c.push(c) - 1; this.k.push(k); while (i) { const p = (i - 1) >> 1; if (this.c[p] <= this.c[i]) break; this.swap(p, i); i = p; } }
  pop(): [number, number] | null {
    if (!this.c.length) return null; const n = this.c.length - 1; this.swap(0, n); const top: [number, number] = [this.c.pop()!, this.k.pop()!];
    for (let i = 0; ;) { const l = 2 * i + 1; let m = i; if (l < n && this.c[l] < this.c[m]) m = l; if (l + 1 < n && this.c[l + 1] < this.c[m]) m = l + 1; if (m === i) return top; this.swap(m, i); i = m; }
  }
  private swap(a: number, b: number) { [this.c[a], this.c[b]] = [this.c[b], this.c[a]]; [this.k[a], this.k[b]] = [this.k[b], this.k[a]]; }
}
