// Turns "from here, to there, walking time" into one instruction.
import { chicago, dayKind } from "./chicago";
import { LINES } from "./lines";
import type { Network, Pattern } from "./network";
import type { Arrival, LineId } from "./types";

export type Leg = { pattern: Pattern; from: number; to: number; ride: number; /** Seconds we expect to wait for it, going by how often it runs. */ wait: number };
export type Route = { legs: Leg[]; /** Seconds from boarding the first train to arriving, waits included. */ total: number;
  /** Seconds this route is marked down for changes and for CTA alerts. Ranks routes; never part of a time we show. */ hassle: number };

/** What to steer around: seconds against each troubled line, and stations (by index) where you can't change. */
export type Avoid = { lines: Map<LineId, number>; closed: Set<number> };
const NOTHING: Avoid = { lines: new Map(), closed: new Set() };

const CHANGE = 120, WALK_CHANGE = 300; // seconds to change trains: same station, or a walk to another one
const MAX_LEGS = 3;
const LAST = 5; // minutes in hand for a line's last train: a missed one leaves you stranded

/** Seconds until trains call at this stop, going by the timetable: 0 while they run, Infinity when the last one has gone. */
function opens(p: Pattern, stop: number, day: { kind: number; minute: number }[], after: number, hand: number) {
  let best = Infinity;
  for (const d of day) {
    const w = p.hours[d.kind][stop], m = d.minute + after / 60;
    for (let i = 0; i < w.length; i += 2) if (m + hand <= w[i + 1]) { best = Math.min(best, Math.max(0, w[i] - m) * 60); break; }
  }
  return best;
}

export const perHour = (p: Pattern, kind: number, hour: number) => p.freq[kind][hour];

/** Best route for each different train you could board first, setting off at `now`. */
export function findRoutes(net: Network, from: number, to: number, now: number, avoid: Avoid = NOTHING): Route[] {
  const kind = dayKind(now, net.holidays), hour = chicago(now).hour;
  const c = chicago(now), minute = c.secs / 60, day = [{ kind, minute }, { kind: dayKind(now - 864e5, net.holidays), minute: minute + 1440 }]; // the small hours belong to yesterday's timetable too
  const wait = (p: Pattern) => Math.min(900, 1800 / Math.max(1, perHour(p, kind, hour)));
  const against = (p: Pattern) => avoid.lines.get(p.line) ?? 0;
  const routes: Route[] = [];
  for (const first of net.patterns) first.stops.forEach((s0, i0) => {
    if (s0.station !== from || i0 === first.stops.length - 1 || opens(first, i0, day, 0, 0) > 3600) return;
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
      reach(frontier, first.stops[j].station, { t: t + against(first), hassle: against(first), legs: [{ pattern: first, from: i0, to: j, ride: t, wait: 0 }] });
    }
    for (let n = 1; n < MAX_LEGS; n++) {
      const boards = new Map<number, Label>();
      for (const [st, l] of frontier) {
        reach(boards, st, { ...l, t: l.t + CHANGE });
        for (const [a, b] of net.walks) if (a === st || b === st) reach(boards, a === st ? b : a, { ...l, t: l.t + WALK_CHANGE });
      }
      const next = new Map<number, Label>();
      for (const p of net.patterns) {
        for (let i = 0; i < p.stops.length - 1; i++) {
          const b = boards.get(p.stops[i].station);
          if (!b || b.legs[b.legs.length - 1].pattern === p) continue;
          const real = b.t - b.hassle, shut = opens(p, i, day, real, LAST); // is there still a train to change to?
          if (shut > 1200) continue;
          const pause = Math.max(wait(p), shut);
          for (let j = i + 1, ride = 0; j < p.stops.length; j++) {
            ride += p.stops[j].leg;
            if (p.stops[j].station === from) break;
            if (opens(p, j, day, real + shut + ride, 0) > 1200) continue; // the last ones may stop short
            // A change has to earn its place: it costs four minutes of hassle on top of the real time.
            const h = 240 + against(p);
            reach(next, p.stops[j].station, { t: b.t + pause + ride + h, hassle: b.hassle + h, legs: [...b.legs, { pattern: p, from: i, to: j, ride, wait: pause }] });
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

/** Are this route's changes still running for a train leaving at `at`? */
export function holds(net: Network, r: Route, at: number) {
  const c = chicago(at), minute = c.secs / 60, day = [{ kind: dayKind(at, net.holidays), minute }, { kind: dayKind(at - 864e5, net.holidays), minute: minute + 1440 }];
  let t = r.legs[0].ride;
  return r.legs.slice(1).every((l) => { t += CHANGE; const shut = opens(l.pattern, l.from, day, t, LAST); t += shut + l.ride; return shut <= 1200 && opens(l.pattern, l.to, day, t, 0) <= 1200; });
}

export type Option = { arrival: Arrival; route: Route; board: number; reach: number; /** One for each change: when the next train is due there, or null if we only know how often it runs. */ links: Link[] };
export type Link = { at: number; scheduled: boolean } | null;
/** Trains due at the stations where you might change, by station id. */
export type Due = Record<string, Arrival[]>;
export type Answer =
  | { kind: "none"; reason: string; /** The line runs at this hour, but CTA lists no train to catch. We don't know if one is coming, so we say so. `arriving`: trains due to end their run here. */ unsure?: { line: LineId; arriving: number[] } }
  | {
      kind: "go"; option: Option; /** Whole minutes until you should leave with SPARE minutes in hand or, with no walk to count, until the train. */ leaveIn: number;
      later: Option[]; level: "ok" | "warn"; status: string; every: number | null;
    };

/** Does this arriving train do the first leg of this route, and go far enough? */
export function serves(net: Network, a: Arrival, leg: Leg) {
  const p = leg.pattern;
  if (a.line !== p.line || a.stop !== p.stops[leg.from].stop) return false;
  // Local and express Purple trains share platforms but not destinations.
  if (p.line === "P" && !(a.dest === p.dest || (p.loop >= 0 && a.dest === "Loop"))) return false;
  if (!a.destStation) return true;
  const end = p.stops.findIndex((s, i) => i > leg.from && net.stations[s.station].id === a.destStation);
  return end < 0 ? p.line !== "G" : end >= leg.to; // Green splits in two: the wrong branch will not do
}

/** Follows a route train by train from boarding at `a.at`. Uses the trains really due where CTA lists them, and the usual wait where it doesn't. */
function follow(net: Network, r: Route, a: Arrival, due: Due): { reach: number; links: Link[] } {
  const place = (l: Leg, i: number) => l.pattern.stops[i].station, links: Link[] = [];
  let t = a.at, run = `${a.line}${a.run}`;
  r.legs.forEach((l, k) => {
    if (k) {
      const was = r.legs[k - 1], ready = t + (place(was, was.to) === place(l, l.from) ? CHANGE : WALK_CHANGE) * 1000;
      const next = (due[net.stations[place(l, l.from)].id] ?? []).filter((x) => x.at >= ready && serves(net, x, l)).sort((x, y) => x.at - y.at)[0];
      links.push(next ? { at: next.at, scheduled: next.scheduled } : null);
      t = next ? next.at : ready + l.wait * 1000; run = next ? `${next.line}${next.run}` : "";
    }
    // Where CTA also says when this same train gets to the change, believe that over the timetable's ride.
    const usual = t + l.ride * 1000, seen = (due[net.stations[place(l, l.to)].id] ?? []).find((x) => `${x.line}${x.run}` === run && x.at > t && Math.abs(x.at - usual) < 600e3);
    t = seen ? seen.at : usual;
  });
  return { reach: t, links };
}

/** Minutes to spare on the platform. In a recording of live trains (24 Dec 2026), about 1 in 100 predictions had the train coming more than two minutes early. */
export const SPARE = 2;

export function answer(net: Network, routes: Route[], arrivals: Arrival[], walkMin: number | null, now: number, /** Plans again for a train leaving at `at`: late at night, the change that works now may not work then. */ replan?: (at: number) => Route[], due: Due = {}): Answer {
  if (!routes.length) return { kind: "none", reason: "No trains run between these stations at this hour." };
  const options: Option[] = [];
  for (const a of arrivals) {
    let route = routes.find((r) => serves(net, a, r.legs[0])); // routes come best first
    if (route && replan && a.at > now && !holds(net, route, a.at)) route = replan(a.at).find((r) => serves(net, a, r.legs[0]));
    if (route && a.at > now) options.push({ arrival: a, route, board: a.at, ...follow(net, route, a, due) });
  }
  const walk = (walkMin ?? 0) * 60e3, spare = walkMin === null ? 0 : SPARE * 60e3;
  const catchable = options.filter((o) => o.board - walk >= now - 20e3);
  if (!catchable.length && options.length) return { kind: "none", reason: "You can't get there in time for any train CTA lists so far. We'll keep checking." };
  if (!catchable.length) {
    const { pattern: p, from } = routes[0].legs[0], here = net.stations[p.stops[from].station].id;
    const ending = arrivals.filter((a) => a.destStation === here && a.at > now && !a.scheduled), line = routes.map((r) => r.legs[0].pattern.line).find((l) => ending.some((a) => a.line === l)) ?? p.line;
    return { kind: "none", reason: "CTA isn't listing any departures for this trip right now. Don't head out yet. We'll keep checking.",
      unsure: { line, arriving: ending.filter((a) => a.line === line).map((a) => a.at).slice(0, 3) } };
  }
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

/** "Change at Fullerton for the Brown Line" for each change of train, with its time when we have one. */
export function changes(net: Network, r: Route, links: Link[] = []) {
  return r.legs.slice(1).map((l, i) => ({ link: links[i] ?? null,
    station: net.stations[l.pattern.stops[l.from].station].name, line: l.pattern.line,
    text: `Change at ${net.stations[l.pattern.stops[l.from].station].name} for the ${LINES[l.pattern.line].name} Line`,
  }));
}

/** The stations where you'd board a second or third train. */
export const via = (net: Network, r: Route) => r.legs.slice(1).map((l) => net.stations[l.pattern.stops[l.from].station].id);
