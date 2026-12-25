import { chicago } from "./chicago";
import type { Network } from "./network";
import { CLOSE, walkTo, type Spot } from "./start";

/** Shortcuts, both optional. Each is a station or an address. */
export type Places = { home: string | null; work: string | null };
/** The trip on screen, between stations or addresses, or from wherever you are. */
export type Going = { to: string; from: string | "here" };

const PLACES = "leaveby.places.v1", GOING = "leaveby.going.v1";
const OLD = ["leaveby.trip.v1", "elbound.trip.v1"]; // the first version saved one home-work trip: keep its stations

const read = (s: () => Storage, key: string) => { try { return JSON.parse(s().getItem(key) ?? "null"); } catch { return null; } };
const write = (s: () => Storage, key: string, v: unknown) => { try { if (v) s().setItem(key, JSON.stringify(v)); else s().removeItem(key); } catch { /* private browsing: works until the tab closes */ } };
const device = () => localStorage, tab = () => sessionStorage;

/** Saved on this device only: there are no accounts. */
export function loadPlaces(valid: (id: string) => boolean): Places {
  const p = read(device, PLACES) ?? OLD.map((k) => read(device, k)).find(Boolean), ok = (id: unknown) => (typeof id === "string" && valid(id) ? id : null);
  return { home: ok(p?.home), work: ok(p?.work) };
}
export function savePlaces(p: Places) { write(device, PLACES, p); for (const k of OLD) write(device, k, null); }

/** The current trip survives a reload but not closing the tab. Your position is never saved. */
export function loadGoing(valid: (id: string) => boolean): Going | null {
  const g = read(tab, GOING);
  return g && valid(g.to) && (g.from === "here" || valid(g.from)) && g.from !== g.to ? { to: g.to, from: g.from } : null;
}
export const saveGoing = (g: Going | null) => write(tab, GOING, g);

/** With home and work saved: work in the morning, home later, or the other one if you're already there. */
export function likely(net: Network, p: Places, spot: Spot, now: number): string | null {
  if (!p.home || !p.work) return null;
  const [first, second] = chicago(now).hour < 12 ? [p.work, p.home] : [p.home, p.work];
  return walkTo(net, spot, first) > CLOSE ? first : second;
}
