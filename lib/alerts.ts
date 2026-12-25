// Decides which of CTA's service alerts matter for a trip or a station.
import type { Network } from "./network";
import type { Avoid, Route } from "./plan";
import type { Alert, LineId } from "./types";

const CLOSED = /\bclos(ed|ure|ing)\b|bypass|not stopping/i, PARTLY = /entrance|exit|parking|stair/i;
const closes = (a: Alert) => CLOSED.test(a.title) && !PARTLY.test(a.title);
const here = (a: Alert, ids: string[]) => a.stations.some((s) => ids.includes(s));

export type Relevant = { trouble: Alert[]; elevators: Alert[] };

/** Trouble on the lines you ride, plus closures and elevator outages at the stations you use. */
export function tripAlerts(net: Network, route: Route, alerts: Alert[]): Relevant {
  const lines = new Set<LineId>(route.legs.map((l) => l.pattern.line));
  const ids = route.legs.flatMap((l) => [l.from, l.to].map((i) => net.stations[l.pattern.stops[i].station].id));
  return {
    trouble: alerts.filter((a) => (a.kind === "trouble" && (a.lines.length ? a.lines.some((l) => lines.has(l)) : here(a, ids)))
      || (a.kind === "notice" && here(a, ids) && closes(a))),
    elevators: alerts.filter((a) => a.kind === "elevator" && here(a, ids)),
  };
}

/** Everything about one station, and trouble on the lines that call there. */
export const stationAlerts = (station: { id: string; lines: LineId[] }, alerts: Alert[]) =>
  alerts.filter((a) => here(a, [station.id]) || (a.kind === "trouble" && a.lines.some((l) => station.lines.includes(l))));

const STOPPED = /suspend|no (train )?service|not (running|operating)|shuttle/i, OVER = /resum|restor|residual/i;
const SLOW = /delay|disrupt|single.?track|reroute/i;

/**
 * Turns alerts into something the planner can use. CTA describes the affected stretch only in prose, so a line is
 * marked down, never ruled out: 5 minutes for delays, 40 for a suspension. News we merely don't recognise is shown but not acted on.
 */
export function toAvoid(net: Network, alerts: Alert[]): Avoid {
  const lines: Avoid["lines"] = new Map(), closed: Avoid["closed"] = new Set();
  for (const a of alerts) {
    if (a.kind === "elevator") continue;
    if (closes(a)) {
      // An alert may also list the stations to use instead, so the headline has to name the closed one.
      for (const id of a.stations) { const i = net.byId.get(id); if (i !== undefined && a.title.toLowerCase().includes(net.stations[i].name.toLowerCase())) closed.add(i); }
      continue;
    }
    if (a.kind !== "trouble") continue;
    const all = `${a.title} ${a.text}`, cost = STOPPED.test(all) && !OVER.test(all) ? 2400 : SLOW.test(a.title) ? 300 : 0;
    if (cost) for (const l of a.lines) lines.set(l, Math.max(cost, lines.get(l) ?? 0));
  }
  return { lines, closed };
}

/** Trouble the usual way would have met and the chosen way doesn't. */
export function dodged(net: Network, usual: Route, chosen: Route, alerts: Alert[], avoid: Avoid): Alert[] {
  const met = new Set(tripAlerts(net, chosen, alerts).trouble);
  const acted = (a: Alert) => a.lines.some((l) => avoid.lines.has(l)) || a.stations.some((s) => avoid.closed.has(net.byId.get(s) ?? -1));
  return tripAlerts(net, usual, alerts).trouble.filter((a) => !met.has(a) && acted(a));
}
