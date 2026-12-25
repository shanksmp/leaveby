// Where a trip starts: which stations you could walk to, how long that takes, and which one gets you there best.
import type { Network } from "./network";
import type { Answer } from "./plan";
import { toModel } from "./geo";
import { readAddress } from "./address";

/** Metres east and north of the Loop. Worked out on the device and never sent anywhere. */
export type Spot = { x: number; y: number };
/** `walk` is minutes, or null when we don't know where you are and only know the station. */
export type Start = { station: string; walk: number | null };

const PACE = 80, PLATFORM = 1; // metres a minute (an easy walk), and a minute to reach the platform
export const FAR = 30, CLOSE = 10; // minutes: too far to suggest walking to; close enough not to need a train

export const spotAt = (lng: number, lat: number): Spot => { const [x, y] = toModel(lng, lat); return { x, y }; };

/** Two pairs of stations share both a name and a line. CTA tells them apart by branch, and so do we. */
const BRANCH: Record<string, string> = { "40750": "O'Hare branch", "40670": "O'Hare branch", "40980": "Forest Park branch", "40220": "Forest Park branch" };
export const branchOf = (id: string): string | null => BRANCH[id] ?? null;
export const fullName = (s: { id: string; name: string }) => (BRANCH[s.id] ? `${s.name} (${BRANCH[s.id]})` : s.name);

/** A station or an address, by its id. */
export function placeAt(net: Network, id: string): { id: string; name: string; x: number; y: number } {
  const i = net.byId.get(id); if (i !== undefined) return { ...net.stations[i], name: fullName(net.stations[i]) };
  const a = readAddress(id); if (!a) throw new Error(`No such place: ${id}`);
  return { ...a, name: a.label };
}

/** Chicago's streets run north-south and east-west, so the way there is along one and then the other. */
export function walkTo(net: Network, spot: Spot, id: string): number {
  const s = placeAt(net, id);
  return Math.ceil((Math.abs(s.x - spot.x) + Math.abs(s.y - spot.y)) / PACE) + PLATFORM;
}

/** The nearest station, plus up to two others not much further away that offer a line the nearer ones don't. */
export function starts(net: Network, spot: Spot, to: string | null): Start[] {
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

export type Plan = { start: Start; /** Where to get off for an address, and the walk from there. */ end?: Start | null; result: Answer | null };
export const planKey = (p: Plan) => (p.end ? `${p.start.station}>${p.end.station}` : p.start.station);
/** When you'd be at the door, walk included. */
export const doorAt = (p: Plan) => (p.result?.kind === "go" ? p.result.option.reach + (p.end?.walk ?? 0) * 60e3 : Infinity);
/** The plan that gets you there first. Sticks with the one on screen unless another is clearly better, so the answer doesn't flicker. */
export function choose<T extends Plan>(plans: T[], keep: string | null): T | undefined {
  // Two minutes of walking have to save at least one minute of travel.
  const cost = (p: T) => (p.result?.kind === "go" ? doorAt(p) + p.result.option.route.hassle * 1000 + ((p.start.walk ?? 0) + (p.end?.walk ?? 0)) * 30e3 : Infinity);
  const best = plans.reduce<T | undefined>((a, b) => (a && cost(a) <= cost(b) ? a : b), undefined);
  const kept = plans.find((p) => planKey(p) === keep);
  return kept && best && cost(kept) < Infinity && cost(kept) - cost(best) < 120e3 ? kept : best;
}
