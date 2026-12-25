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

/** The nearest station, plus up to two others not much further away that offer a line the nearer ones don't. `keep` is the one you're already heading for: it stays listed as you walk. */
export function starts(net: Network, spot: Spot, to: string | null, keep: string | null = null): Start[] {
  const near = net.stations.filter((s) => s.id !== to).map((s) => ({ s, walk: walkTo(net, spot, s.id) }))
    .filter((n) => n.walk <= FAR).sort((a, b) => a.walk - b.walk);
  const lines = new Set<string>(), out: Start[] = [];
  for (const { s, walk } of near) {
    if (out.length === 3 || walk > near[0].walk + 10) break;
    if (out.length && s.lines.every((l) => lines.has(l))) continue;
    s.lines.forEach((l) => lines.add(l));
    out.push({ station: s.id, walk });
  }
  const held = near.find((n) => n.s.id === keep);
  if (held && held.walk <= near[0].walk + 10 && !out.some((o) => o.station === keep)) out.push({ station: held.s.id, walk: held.walk });
  return out;
}

export type Plan = { start: Start; /** Where to get off for an address, and the walk from there. */ end?: Start | null; result: Answer | null };
export const planKey = (p: Plan) => (p.end ? `${p.start.station}>${p.end.station}` : p.start.station);
/** When you'd be at the door, walk included. */
export const doorAt = (p: Plan) => (p.result?.kind === "go" ? p.result.option.reach + (p.end?.walk ?? 0) * 60e3 : Infinity);
// Two minutes of walking have to save at least one minute of travel.
const cost = (p: Plan) => (p.result?.kind === "go" ? doorAt(p) + p.result.option.route.hassle * 1000 + ((p.start.walk ?? 0) + (p.end?.walk ?? 0)) * 30e3 : Infinity);
const cheapest = <T extends Plan>(plans: T[]) => plans.reduce<T | undefined>((a, b) => (a && cost(a) <= cost(b) ? a : b), undefined);
const CLEARLY = 120e3; // two minutes better, or it isn't worth a change of plan

/** The plan that gets you there first. Once a station has been given it stays: you may already be walking to it. Only a station with no train to catch is dropped. */
export function choose<T extends Plan>(plans: T[], keep: string | null): T | undefined {
  const best = cheapest(plans), mine = plans.filter((p) => p.start.station === keep?.split(">")[0]);
  if (!mine.length) return best;
  const first = cheapest(mine)!, kept = mine.find((p) => planKey(p) === keep);
  const hold = kept && (!kept.result || cost(kept) - cost(first) < CLEARLY) ? kept : first; // where to get off may still change
  return hold.result?.kind === "none" && best?.result?.kind === "go" ? best : hold;
}

/** A clearly better way from another station, to offer rather than impose. */
export function better<T extends Plan>(plans: T[], plan: T | undefined): { plan: T; why: "faster" | "trouble" } | null {
  const other = plan && cheapest(plans.filter((p) => p.start.station !== plan.start.station));
  if (!plan || other?.result?.kind !== "go" || plan.result?.kind !== "go" || cost(plan) - cost(other) < CLEARLY) return null;
  if (doorAt(plan) - doorAt(other) >= CLEARLY) return { plan: other, why: "faster" };
  const marked = (p: Plan) => (p.result?.kind === "go" ? p.result.option.route.hassle - 240 * (p.result.option.route.legs.length - 1) : 0); // what CTA alerts count against it
  return marked(plan) > marked(other) ? { plan: other, why: "trouble" } : null;
}

/** The nearest stations, whichever lines they're on. A few more than we show, because the real walk can change the order. */
export function closest(net: Network, spot: Spot, most = 8) {
  return net.stations.map((s) => ({ id: s.id, name: s.name, lines: s.lines, x: s.x, y: s.y, walk: walkTo(net, spot, s.id), metres: Math.hypot(s.x - spot.x, s.y - spot.y) }))
    .sort((a, b) => a.walk - b.walk || a.metres - b.metres).slice(0, most);
}
