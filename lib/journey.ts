// A planned trip as something to follow: the stretch of track it uses, and what to do one step at a time.
import { LINES } from "./lines";
import { type Network, type Pattern, type TrackPoint, trackPoint } from "./network";
import { holds, serves, type Leg, type Route } from "./plan";
import type { Arrival, LineId } from "./types";

/** The part of a line you ride, between two distances along it. */
export type Path = { pattern: Pattern; a: number; b: number };
export const pathOf = (r: Route): Path[] => r.legs.map((l) => ({ pattern: l.pattern, a: l.pattern.stops[l.from].s, b: l.pattern.stops[l.to].s }));
/** The same for every plan that rides the same trains between the same stops. */
export const routeKey = (r: Route) => r.legs.map((l) => `${l.pattern.index}:${l.from}:${l.to}`).join();

/** Samples along a path, starting and ending exactly at its stations. `fine`: how many to each stretch of track data. */
export function samples(p: Path, fine = 1): number[] {
  const step = p.pattern.step / fine, out = [p.a];
  for (let i = Math.floor(p.a / step) + 1; i * step < p.b; i++) if (i * step - p.a > 1 && p.b - i * step > 1) out.push(i * step);
  out.push(p.b);
  return out;
}
export type Piece = { line: LineId; color: string; under: boolean; points: [number, number][] };
/** A path as coloured lines, cut where it goes underground. */
export function pieces(p: Path, every = 1): Piece[] {
  const out: Piece[] = [], at = {} as TrackPoint, all = samples(p); let now: Piece | null = null;
  all.forEach((s, i) => {
    trackPoint(p.pattern, s, at); const point: [number, number] = [at.x, at.y];
    if (!now || now.under !== at.under) { now?.points.push(point); now = { line: p.pattern.line, color: LINES[p.pattern.line].color, under: at.under, points: [point] }; out.push(now); }
    else if (i % every === 0 || i === all.length - 1) now.points.push(point);
  });
  return out.filter((x) => x.points.length > 1);
}

const station = (net: Network, l: Leg, i: number) => net.stations[l.pattern.stops[i].station];
export const boardAt = (net: Network, l: Leg) => station(net, l, l.from);
export const leaveAt = (net: Network, l: Leg) => station(net, l, l.to);
/** Every station the trip calls at, and the ones where you get on or off. */
export const calledAt = (net: Network, r: Route) => [...new Set(r.legs.flatMap((l) => l.pattern.stops.slice(l.from, l.to + 1).map((s) => net.stations[s.station].id)))];
export const usedAt = (net: Network, r: Route) => [...new Set(r.legs.flatMap((l) => [boardAt(net, l).id, leaveAt(net, l).id]))];

/** A trip you've started. The route no longer changes by itself; only its times do. */
export type Trip = { route: Route; start: string; /** Minutes to the first station, or null with no walk to count. */ walk: number | null; /** For an address: where to get off, and the minutes from there. */ end: string | null; after: number | null; step: number; since: number; /** The train you said you're on, like "Red-812". */ aboard?: string | null };
export type Step = { kind: "walk"; to: string | null; /** Null when the walk can't be timed. */ minutes: number | null } | { kind: "ride"; leg: number };
/** Walk, each train in turn, then the walk to the door. `to` is null for the door. */
export const steps = (t: Trip): Step[] => [
  ...(t.walk === null ? [] : [{ kind: "walk" as const, to: t.start, minutes: t.walk }]),
  ...t.route.legs.map((_, leg) => ({ kind: "ride" as const, leg })),
  ...(t.end ? [{ kind: "walk" as const, to: null, minutes: t.after }] : []),
];
/** Trains listed for one leg that go far enough, soonest first. For the first leg, only those whose changes will still be running. */
export const boarding = (net: Network, t: Trip, leg: number, list: Arrival[], now: number) =>
  list.filter((a) => a.at > now && serves(net, a, t.route.legs[leg]) && (leg > 0 || holds(net, t.route, a.at))).sort((a, b) => a.at - b.at);

// Phones drop pages in the background, so a started trip is kept until the tab closes. Never a position or an address.
const KEY = "leaveby.started.v1", LONGEST = 4 * 3600e3;
export function saveTrip(t: Trip | null) {
  try {
    if (!t) return void sessionStorage.removeItem(KEY);
    const { route, ...rest } = t;
    sessionStorage.setItem(KEY, JSON.stringify({ ...rest, total: route.total, hassle: route.hassle, legs: route.legs.map((l) => ({ ...l, pattern: l.pattern.index })) }));
  } catch { /* private browsing: works until the page closes */ }
}
export function loadTrip(net: Network, now: number): Trip | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (!s || !(now - s.since < LONGEST) || !net.byId.has(s.start) || (s.end !== null && !net.byId.has(s.end))) return null;
    const legs: Leg[] = s.legs.map((l: Omit<Leg, "pattern"> & { pattern: number }) => ({ ...l, pattern: net.patterns[l.pattern] }));
    if (!legs.length || legs.some((l) => !l.pattern?.stops[l.from] || !l.pattern.stops[l.to] || l.from >= l.to)) return null;
    const t: Trip = { route: { legs, total: s.total, hassle: s.hassle }, start: s.start, walk: s.walk, end: s.end, after: s.after, step: s.step, since: s.since, ...(typeof s.aboard === "string" ? { aboard: s.aboard } : {}) };
    return steps(t)[t.step] ? t : null;
  } catch { return null; }
}

/** Tells whether a train is on the stretch you'll ride: the same line, either direction, within a couple of blocks. */
export function onPath(trip: Path[]): (t: { pattern: Pattern; s: number }) => boolean {
  const CELL = 200, cell = (line: string, x: number, y: number) => `${line} ${Math.round(x / CELL)} ${Math.round(y / CELL)}`, near = new Set<string>(), at = {} as TrackPoint;
  for (const p of trip) for (const s of samples(p)) { trackPoint(p.pattern, s, at); for (const dx of [-CELL, 0, CELL]) for (const dy of [-CELL, 0, CELL]) near.add(cell(p.pattern.line, at.x + dx, at.y + dy)); }
  return (t) => { const i = Math.max(0, Math.min(t.pattern.n - 1, Math.round(t.s / t.pattern.step))); return near.has(cell(t.pattern.line, t.pattern.x[i], t.pattern.y[i])); };
}
