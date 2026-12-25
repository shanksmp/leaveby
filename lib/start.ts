// Where a trip starts: which stations you could walk to, how long that takes, and which one gets you there best.
import type { Network } from "./network";
import type { Answer } from "./plan";
import { toModel } from "./geo";

/** Metres east and north of the Loop. Worked out on the device and never sent anywhere. */
export type Spot = { x: number; y: number };
/** `walk` is minutes, or null when we don't know where you are and only know the station. */
export type Start = { station: string; walk: number | null };

const PACE = 80, PLATFORM = 1; // metres a minute (an easy walk), and a minute to reach the platform
export const FAR = 30, CLOSE = 10; // minutes: too far to suggest walking to; close enough not to need a train

export const spotAt = (lng: number, lat: number): Spot => { const [x, y] = toModel(lng, lat); return { x, y }; };

/** Chicago's streets run north-south and east-west, so the way there is along one and then the other. */
export function walkTo(net: Network, spot: Spot, id: string): number {
  const s = net.stations[net.byId.get(id)!];
  return Math.ceil((Math.abs(s.x - spot.x) + Math.abs(s.y - spot.y)) / PACE) + PLATFORM;
}

/** The nearest station, plus up to two others not much further away that offer a line the nearer ones don't. */
export function starts(net: Network, spot: Spot, to: string): Start[] {
  const near = net.stations.filter((s) => s.id !== to).map((s) => ({ s, walk: walkTo(net, spot, s.id) }))
    .filter((n) => n.walk <= FAR).sort((a, b) => a.walk - b.walk);
  const lines = new Set<string>(), out: Start[] = [];
  for (const { s, walk } of near) {
    if (out.length === 3 || walk > near[0].walk + 10) break;
    if (out.length && s.lines.every((l) => lines.has(l))) continue;
    s.lines.forEach((l) => lines.add(l));
    out.push({ station: s.id, walk });
  }
  return out;
}

/** The start that gets you there first. Sticks with the one on screen unless another is clearly better, so the answer doesn't flicker. */
export function choose<T extends { start: Start; result: Answer | null }>(plans: T[], keep: string | null): T | undefined {
  // Two minutes of walking have to save at least one minute of travel.
  const cost = (p: T) => (p.result?.kind === "go" ? p.result.option.reach + p.result.option.route.hassle * 1000 + (p.start.walk ?? 0) * 30e3 : Infinity);
  const best = plans.reduce<T | undefined>((a, b) => (a && cost(a) <= cost(b) ? a : b), undefined);
  const kept = plans.find((p) => p.start.station === keep);
  return kept && best && cost(kept) < Infinity && cost(kept) - cost(best) < 120e3 ? kept : best;
}
