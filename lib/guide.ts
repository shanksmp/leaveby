// Following a started trip from eye level: how far along the walk you are, which train is yours, and when to get off.
import type { Network } from "./network";
import type { Leg } from "./plan";
import type { Spot } from "./start";
import { placeReport } from "./motion";
import type { Arrival, TrainReport } from "./types";
import type { Walk } from "./walk";

type XY = [number, number];
/** Where the phone says you are, give or take `within` metres. */
export type Fix = Spot & { within?: number };
/** What the map shows from where you are. `at`: metres east and north of the Loop. */
export type Guide<P = number> =
  | { kind: "walk"; line: XY[]; at: Fix | null }
  /** On the platform, looking the way your train comes from. A pattern and how far along it the station is. */
  | { kind: "wait"; pattern: P; s: number }
  | { kind: "aboard"; train: string };

/** The closest point of a walk: metres along it, metres away from it, and metres still to go. `was`: metres along it a moment ago, so that where the walk doubles back you stay on the same side. */
export function along(line: XY[], p: Spot, was?: number): { s: number; off: number; left: number } {
  let best = Infinity, off = 0, s = 0, total = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), u = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / (l * l || 1)));
    const d = Math.hypot(a[0] + u * dx - p.x, a[1] + u * dy - p.y);
    const at = total + u * l, score = d + (was === undefined ? 0 : Math.min(20, Math.abs(at - was) * 0.08));
    if (score < best) { best = score; off = d; s = at; }
    total += l;
  }
  return { s, off, left: total - s };
}
/** The point `s` metres along a walk, stopping at its ends. */
export function pointAt(line: XY[], s: number): XY {
  let left = Math.max(0, s);
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= l && l) return [a[0] + ((b[0] - a[0]) * left) / l, a[1] + ((b[1] - a[1]) * left) / l];
    left -= l;
  }
  return line[line.length - 1];
}
export const LOST = 60, ELSEWHERE = 400; // metres from the blue line: off the route; or not on this walk at all, as when planning from home for later

/** The walk to keep showing on the way. Your place is looked up again and again, but the line under your feet only changes once you've left it. */
export function keepWalk(kept: Walk | null, fresh: Walk | null, at: Spot | null): Walk | null {
  return kept && (!fresh || !at || along(kept.line, at).off <= LOST) ? kept : fresh;
}

/** Off the blue line by more than the phone's own doubt about where you are: a wrong turn, unless it's only the last few steps to the door. */
export function strayed(line: XY[], at: Fix): boolean {
  const { off, left } = along(line, at);
  return off > Math.max(30, (at.within ?? 0) * 1.5) && off < ELSEWHERE && left > 40;
}

/** What to do next on a walk, and in how many metres. Null once the last turn is behind you. */
export function nextTurn(w: Walk, left: number): { text: string; turn: number | null; metres: number } | null {
  let end = w.steps.reduce((sum, x) => sum + x.metres, 0); // from this step's start to the door
  for (const [i, step] of w.steps.entries()) {
    const ahead = left - end; end -= step.metres;
    if (i ? ahead > 8 : ahead > -25) return { text: step.text, turn: step.turn, metres: Math.max(0, Math.round(ahead)) };
  }
  return null;
}

export type Held = { id: string; at: number };
const idOf = (a: Arrival) => `${a.line}-${a.run}`;
const BOARDING = 90e3;
/** Your train while you wait. It stays yours for a moment after it's due: CTA drops it from the list just as you're getting on. */
export function hold(have: Held | null, list: Arrival[], now: number): Held | null {
  const same = have && list.find((a) => idOf(a) === have.id);
  if (same) return same.at === have.at ? have : { id: have.id, at: same.at };
  if (have && now < have.at + BOARDING && now > have.at - BOARDING) return have;
  return list[0] ? { id: idOf(list[0]), at: list[0].at } : null;
}

/** Stops until you get off, counting that one. 0: you've passed it. Null when the train isn't on your stretch yet, or CTA hasn't said. */
export function stopsLeft(net: Network, leg: Leg, nextStation: string | undefined): number | null {
  const i = net.byId.get(nextStation ?? ""); if (i === undefined) return null;
  const k = leg.pattern.stops.findIndex((s, n) => n > leg.from && s.station === i);
  return k < 0 ? null : k > leg.to ? 0 : leg.to - k + 1;
}
/** When your train reaches the station where you get off. */
export const getsThere = (train: string, list: Arrival[], now: number) => list.find((a) => idOf(a) === train && a.at > now - 60e3 && a.at < now + 3 * 3600e3)?.at ?? null;

export type Coming = { id: string; name: string; /** Milliseconds. */ at: number; /** CTA gave this time. The rest are worked out from the usual running time. */ sure: boolean };
/** Where a train stops next, up to where its run ends. */
export function nextStops(net: Network, r: TrainReport, now: number): Coming[] {
  const c = placeReport(net, r); if (!c) return [];
  const { stops } = c.pattern, end = stops.findIndex((s, i) => i >= c.next && net.stations[s.station].id === r.destStation), out: Coming[] = [];
  let at = Math.max(r.arrives, now);
  for (let i = c.next; i <= (end < 0 ? stops.length - 1 : end); i++) {
    if (i > c.next) at += stops[i].leg * 1000;
    const s = net.stations[stops[i].station]; out.push({ id: s.id, name: s.name, at, sure: i === c.next });
  }
  return out;
}
