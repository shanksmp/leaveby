import { type Network, type Pattern, projectOnTrack } from "./network";
import { toModel } from "./geo";
import { LINES } from "./lines";
import type { TrainReport } from "./types";

export const CAR = 14.8; // metres from one car to the next
export const DWELL = 20; // seconds with doors open

/** Leave a station, cruise, brake into the next one. Takes and returns 0..1. */
export function stationToStation(u: number) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const r = 0.22, v = 1 / (1 - r); // share of the time spent speeding up and slowing down
  if (u < r) return (v * u * u) / (2 * r);
  if (u > 1 - r) return 1 - (v * (1 - u) * (1 - u)) / (2 * r);
  return v * (u - r / 2);
}
/** Already rolling, braking into the station. */
const rollingIn = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : 1 - Math.pow(1 - u, 1.45));

const GUESS = 40e3; // ms

/** What we believe a train is doing, from its last report. */
export type Course = { pattern: Pattern; next: number; s0: number; t0: number; arrives: number; fromStation: boolean;
  /** Only the next stop is known, not the position: worth less than an earlier report for the same stretch. */ vague: boolean };

export function courseAt(c: Course, now: number): number {
  const { pattern: p } = c, target = p.stops[c.next].s;
  if (now < c.arrives) {
    const u = (now - c.t0) / Math.max(1, c.arrives - c.t0);
    return c.s0 + (target - c.s0) * (c.fromStation ? stationToStation(u) : rollingIn(u));
  }
  // Past its last known stop: allow for a report that is a little late, no more. CTA reports a moving train at least once a minute,
  // so one we hear nothing new about is most likely still standing there.
  let t = Math.min(now - c.arrives, GUESS) / 1000, k = c.next;
  while (k < p.stops.length - 1) {
    if (t <= DWELL) return p.stops[k].s;
    t -= DWELL;
    const ride = Math.max(20, p.stops[k + 1].leg - DWELL);
    if (t < ride) return p.stops[k].s + (p.stops[k + 1].s - p.stops[k].s) * stationToStation(t / ride);
    t -= ride; k++;
  }
  return p.stops[k].s;
}

/** Which report to go by. One that only names the next stop adds nothing on the same stretch, and on a new stretch means the train has just set off. */
export function better(have: Course, now: Course): Course {
  if (!now.vague || have.pattern !== now.pattern) return now;
  if (have.next === now.next) return have;
  if (have.next !== now.next - 1) return now;
  const stops = now.pattern.stops, leg = Math.max(20, stops[now.next].leg - DWELL) * 1000;
  return { ...now, s0: stops[have.next].s, arrives: Math.max(now.arrives, now.t0 + leg), fromStation: true };
}

/** Finds which track, direction and distance a report belongs to. Null if it cannot be placed safely. */
export function placeReport(net: Network, r: TrainReport, current?: Pattern): Course | null {
  const [x, y] = toModel(r.lng, r.lat);
  const next = net.byId.get(r.nextStation);
  let best: Course | null = null, bestScore = Infinity;
  for (const p of net.patterns) {
    if (p.line !== r.line) continue;
    for (let k = 0; k < p.stops.length; k++) {
      const st = p.stops[k];
      if (st.stop !== r.nextStop && st.station !== next) continue;
      const from = k ? p.stops[k - 1].s : 0;
      // CTA often names the next stop a little before the train has left the last one, so look back past it.
      const found = projectOnTrack(p, x, y, Math.max(0, from - 700), st.s), off = found.off; let s = found.s;
      let score = off;
      if (st.stop !== r.nextStop) score += 400; // right station, other platform
      if (r.destStation && !p.stops.some((q, i) => i >= k && net.stations[q.station].id === r.destStation)) score += 300;
      if (r.dest !== "Loop" && p.dest !== r.dest) score += 20;
      if (r.dest === "Loop" && k > p.loop + 2) score += 300;
      if (p === current) score -= 15;
      if (score < bestScore) {
        bestScore = score;
        // As a train leaves a station, CTA often gives it the position of the next one, minutes before it gets there. Go by the time left instead.
        const left = (r.arrives - r.at) / 1000, early = k > 0 && st.s - s < 40 && left > 45;
        if (early) s = st.s - (st.s - from) * Math.min(1, left / Math.max(30, st.leg - DWELL));
        // Predictions come in whole minutes and lean early, so don't let a train outrun its timetable either.
        const ride = k ? ((st.s - Math.max(from, s)) / Math.max(1, st.s - from)) * Math.max(20, st.leg - DWELL) * 1000 : 0;
        best = { pattern: p, next: k, s0: s, t0: r.at, arrives: Math.max(r.arrives, r.at + ride, r.at + 4000), fromStation: Math.abs(s - from) < 40, vague: early };
      }
    }
  }
  return bestScore < 900 ? best : null;
}

type Placed = { pattern: Pattern; s: number };
const SPACE = 12; // metres kept clear between two trains
export const trainLength = (p: Pattern) => LINES[p.line].cars * CAR;
/** Where the middle of a train is drawn: the whole train stays on the line, even at its ends. */
export const middle = (t: Placed) => { const half = trainLength(t.pattern) / 2; return Math.max(half, Math.min(t.pattern.len - half, t.s)); };

/**
 * Pairs of trains one behind the other on the same track, with the free metres between them (negative: overlapping).
 * Several lines share tracks and every position is an estimate, so without this trains could run through each other.
 * Whole trains are compared, not their middles: where lines split, a train's tail is still in the way after its middle has gone.
 */
export function queues<T extends Placed>(trains: T[]): { behind: T; ahead: T; room: number }[] {
  const found: { behind: T; ahead: T; room: number }[] = [], at = trains.map((t) => outline(t));
  for (let i = 0; i < trains.length; i++) for (let j = i + 1; j < trains.length; j++) {
    const a = at[i], b = at[j];
    if (Math.abs(a.x - b.x) > 260 || Math.abs(a.y - b.y) > 260) continue;
    const ab = onTrackOf(a, b), ba = onTrackOf(b, a);
    if (!ab && !ba) continue;
    // Seen from both tracks, so the answer doesn't depend on which train is asked first.
    const lead = (ab ? ab.nose - a.nose : 0) - (ba ? ba.nose - b.nose : 0), bAhead = lead > 0, on = bAhead ? ab : ba;
    if (!on) continue; // the one in front has left this track altogether
    const [behind, ahead, me] = bAhead ? [trains[i], trains[j], a] : [trains[j], trains[i], b];
    found.push({ behind, ahead, room: on.tail - me.nose - SPACE });
  }
  return found;
}
type Point = { x: number; y: number; dx: number; dy: number; under: number; /** Metres from here to its nose. */ left: number };
type Outline = { p: Pattern; s: number; nose: number; x: number; y: number; points: Point[] };
/** A train as a row of points along its track, tail first. */
function outline(t: Placed): Outline {
  const p = t.pattern, s = middle(t), long = trainLength(p), points: Point[] = [], n = Math.ceil(long / CAR);
  for (let k = 0; k <= n; k++) {
    const d = Math.max(0, Math.min(p.len, s - long / 2 + (long * k) / n)), i = Math.min(p.n - 2, Math.floor(d / p.step)), u = d / p.step - i, dx = p.x[i + 1] - p.x[i], dy = p.y[i + 1] - p.y[i];
    points.push({ x: p.x[i] + dx * u, y: p.y[i] + dy * u, dx, dy, under: p.under[i], left: long * (1 - k / n) });
  }
  const mid = points[n >> 1]; return { p, s, nose: s + long / 2, x: mid.x, y: mid.y, points };
}
/** The part of train `b` that is on the track of train `a`, in metres along that track: where its tail end is, and where its nose is or would be. */
function onTrackOf(a: Outline, b: Outline): { tail: number; nose: number } | null {
  const p = a.p; let tail = Infinity, nose = 0;
  for (const c of b.points) {
    const on = projectOnTrack(p, c.x, c.y, Math.max(0, a.s - 260), Math.min(p.len, a.s + 260));
    if (on.off > 6) continue;
    const k = Math.min(p.n - 2, Math.floor(on.s / p.step));
    if (p.under[k] !== c.under || (p.x[k + 1] - p.x[k]) * c.dx + (p.y[k + 1] - p.y[k]) * c.dy <= 0) continue; // one below the other, or coming the other way
    if ((p.line === "Red") !== (b.p.line === "Red") && p.wide[k] > 0.5) continue; // four tracks: Red has its own pair
    tail = Math.min(tail, on.s); nose = on.s + c.left;
  }
  return tail < Infinity ? { tail, nose } : null;
}
