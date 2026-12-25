// Turns "from here, to there, walking time" into one instruction.
import { chicago, dayKind } from "./chicago";
import { LINES } from "./lines";
import type { Network, Pattern } from "./network";
import type { Arrival, LineId } from "./types";

export type Leg = { pattern: Pattern; from: number; to: number; ride: number };
export type Route = { legs: Leg[]; /** Seconds from boarding the first train to arriving, waits included. */ total: number;
  /** Seconds this route is marked down for changes and for CTA alerts. Ranks routes; never part of a time we show. */ hassle: number };

/** What to steer around: seconds against each troubled line, and stations (by index) where you can't change. */
export type Avoid = { lines: Map<LineId, number>; closed: Set<number> };
const NOTHING: Avoid = { lines: new Map(), closed: new Set() };

const CHANGE = 120, WALK_CHANGE = 300; // seconds to change trains: same station, or a walk to another one
const MAX_LEGS = 3;

export const perHour = (p: Pattern, kind: number, hour: number) => p.freq[kind][hour];

/** Best route for each different train you could board first. */
export function findRoutes(net: Network, from: number, to: number, now: number, avoid: Avoid = NOTHING): Route[] {
  const kind = dayKind(now, net.holidays), hour = chicago(now).hour;
  const running = (p: Pattern) => Math.max(p.freq[kind][hour], p.freq[kind][(hour + 1) % 24]) > 0;
  const wait = (p: Pattern) => Math.min(900, 1800 / Math.max(1, perHour(p, kind, hour)));
  const against = (p: Pattern) => avoid.lines.get(p.line) ?? 0;
  const routes: Route[] = [];
  for (const first of net.patterns) first.stops.forEach((s0, i0) => {
    if (s0.station !== from || i0 === first.stops.length - 1 || !running(first)) return;
    type Label = { t: number; hassle: number; legs: Leg[] };
    let frontier = new Map<number, Label>();
    let answer: Label | null = null;
    const reach = (map: Map<number, Label>, st: number, l: Label) => {
      if (st === to) { if (!answer || l.t < answer.t) answer = l; return; }
      if (avoid.closed.has(st)) return;
      const have = map.get(st);
      if (!have || l.t < have.t) map.set(st, l);
    };
    for (let j = i0 + 1, t = 0; j < first.stops.length; j++) {
      t += first.stops[j].leg;
      if (first.stops[j].station === from) break; // riding round and back past your own station
      reach(frontier, first.stops[j].station, { t: t + against(first), hassle: against(first), legs: [{ pattern: first, from: i0, to: j, ride: t }] });
    }
    for (let n = 1; n < MAX_LEGS; n++) {
      const boards = new Map<number, Label>();
      for (const [st, l] of frontier) {
        reach(boards, st, { ...l, t: l.t + CHANGE });
        for (const [a, b] of net.walks) if (a === st || b === st) reach(boards, a === st ? b : a, { ...l, t: l.t + WALK_CHANGE });
      }
      const next = new Map<number, Label>();
      for (const p of net.patterns) {
        if (!running(p)) continue;
        for (let i = 0; i < p.stops.length - 1; i++) {
          const b = boards.get(p.stops[i].station);
          if (!b || b.legs[b.legs.length - 1].pattern === p) continue;
          for (let j = i + 1, ride = 0; j < p.stops.length; j++) {
            ride += p.stops[j].leg;
            if (p.stops[j].station === from) break;
            // A change has to earn its place: it costs four minutes of hassle on top of the real time.
            const h = 240 + against(p);
            reach(next, p.stops[j].station, { t: b.t + wait(p) + ride + h, hassle: b.hassle + h, legs: [...b.legs, { pattern: p, from: i, to: j, ride }] });
          }
        }
      }
      frontier = next;
    }
    const a = answer as Label | null;
    if (a) routes.push({ legs: a.legs, total: a.t - a.hassle, hassle: a.hassle });
  });
  const score = (r: Route) => r.total + r.hassle, usual = (r: Route) => r.total + 240 * (r.legs.length - 1);
  routes.sort((a, b) => score(a) - score(b));
  // Troubled routes stay on the list: if nothing else is coming, a slow train beats no answer.
  const quickest = Math.min(...routes.map(usual));
  return routes.filter((r) => score(r) <= score(routes[0]) + 1200 || usual(r) <= quickest + 1200);
}

export type Option = { arrival: Arrival; route: Route; board: number; reach: number };
export type Answer =
  | { kind: "none"; reason: string }
  | {
      kind: "go"; option: Option; /** Whole minutes until you should leave with SPARE minutes in hand or, with no walk to count, until the train. */ leaveIn: number;
      later: Option[]; level: "ok" | "warn"; status: string; every: number | null;
    };

/** Does this arriving train do the first leg of this route, and go far enough? */
function serves(net: Network, a: Arrival, leg: Leg) {
  const p = leg.pattern;
  if (a.line !== p.line || a.stop !== p.stops[leg.from].stop) return false;
  // Local and express Purple trains share platforms but not destinations.
  if (p.line === "P" && !(a.dest === p.dest || (p.loop >= 0 && a.dest === "Loop"))) return false;
  if (!a.destStation) return true;
  const end = p.stops.findIndex((s, i) => i > leg.from && net.stations[s.station].id === a.destStation);
  return end < 0 ? p.line !== "G" : end >= leg.to; // Green splits in two: the wrong branch will not do
}

/** Minutes to spare on the platform. In a recording of live trains (24 Dec 2026), about 1 in 100 predictions had the train coming more than two minutes early. */
export const SPARE = 2;

export function answer(net: Network, routes: Route[], arrivals: Arrival[], walkMin: number | null, now: number): Answer {
  if (!routes.length) return { kind: "none", reason: "No trains run between these stations at this hour." };
  const options: Option[] = [];
  for (const a of arrivals) {
    const route = routes.find((r) => serves(net, a, r.legs[0])); // routes come best first
    if (route && a.at > now) options.push({ arrival: a, route, board: a.at, reach: a.at + route.total * 1000 });
  }
  const walk = (walkMin ?? 0) * 60e3, spare = walkMin === null ? 0 : SPARE * 60e3;
  const catchable = options.filter((o) => o.board - walk >= now - 20e3);
  if (!catchable.length) return { kind: "none", reason: options.length ? "You can't reach any train due in the next hour in time." : "No trains are predicted here in the next hour." };
  // First to get you there, but every change has to save at least four minutes: connections are only estimates.
  // Between equals, the later train wins: no reason to rush out for nothing.
  const cost = (o: Option) => o.reach + o.route.hassle * 1000;
  let pick = catchable.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  for (const o of catchable) if (o.board > pick.board && cost(o) - cost(pick) < 60e3) pick = o;
  // Having steered around a troubled line, don't then list its trains as the next ones to catch.
  const alerted = (o: Option) => o.route.hassle - 240 * (o.route.legs.length - 1);
  const later = catchable.filter((o) => o.board > pick.board && alerted(o) <= alerted(pick)).slice(0, 3);

  const kind = dayKind(now, net.holidays), hour = chicago(now).hour;
  const lines = new Set<LineId>([pick.arrival.line]);
  const rate = routes.filter((r) => lines.has(r.legs[0].pattern.line)).reduce((s, r) => s + perHour(r.legs[0].pattern, kind, hour), 0);
  const every = rate ? 60 / rate : null;
  const tooLong = Math.max(12, (every ?? 10) * 1.8);
  const before = options.filter((o) => o.board < pick.board).at(-1);
  const wait = (pick.board - (before?.board ?? now)) / 60e3, after = later[0] ? (later[0].board - pick.board) / 60e3 : null;

  let level: "ok" | "warn" = "warn", status: string;
  if (pick.arrival.delayed) status = `This train is running late. The time shown already allows for it.`;
  else if (wait >= tooLong) status = before ? `Long gap: ${Math.round(wait)} min between trains right now.` : `Long gap: no train for the next ${Math.round(wait)} min.`;
  else if (after !== null && after >= tooLong) status = `Don't miss this one. The next is ${Math.round(after)} min later.`;
  else { level = "ok"; status = "Running normally"; }
  return { kind: "go", option: pick, leaveIn: Math.max(0, Math.floor((pick.board - walk - spare - now) / 60e3)), later, level, status, every };
}

/** "Change at Fullerton for the Brown Line" for each change of train. */
export function changes(net: Network, r: Route) {
  return r.legs.slice(1).map((l) => ({
    station: net.stations[l.pattern.stops[l.from].station].name, line: l.pattern.line,
    text: `Change at ${net.stations[l.pattern.stops[l.from].station].name} for the ${LINES[l.pattern.line].name} Line`,
  }));
}
