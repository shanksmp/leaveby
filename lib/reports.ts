// What riders tell each other about a train or station. Only set choices: no words, photos or descriptions of people.
import { DANGERS } from "./safety";

export type Car = "front" | "middle" | "back";
export const CARS: { id: Car; title: string }[] = [{ id: "front", title: "Front" }, { id: "middle", title: "Middle" }, { id: "back", title: "Back" }];
/** `place` is a train, like "Red-812", or a station id. */
export type Report = { id: string; kind: string; place: string; car: Car | null; at: number; /** When somebody there last said it's happening. */ seen: number; /** How many riders have said so. */ riders: number };
export type ReportList = { at: number; reports: Report[] };
export type Told = { do: "report"; kind: string; place: string; car: Car | null; rider: string } | { do: "vote"; id: string; still: boolean; rider: string };

const MIN = 60e3;
export const LIFE = 15 * MIN, DOUBT = 5 * MIN, LONGEST = 120 * MIN;
export type Filed = { id: string; kind: string; place: string; car: Car | null; at: number; by: string; votes: { by: string; still: boolean; at: number }[] };

/** What to show for a report, or null once it's over: nobody has confirmed it lately, two riders say it's finished, or the one who sent it does. */
export function standing(f: Filed, now: number): Report | null {
  const yes = f.votes.filter((v) => v.still && v.by !== f.by), seen = Math.max(f.at, ...f.votes.filter((v) => v.still).map((v) => v.at));
  const no = f.votes.filter((v) => !v.still && v.at >= seen);
  if (no.length > 1 || no.some((v) => v.by === f.by) || now - f.at > LONGEST || now - seen > (no.length ? DOUBT : LIFE)) return null;
  return { id: f.id, kind: f.kind, place: f.place, car: f.car, at: f.at, seen, riders: 1 + yes.length };
}

export const shareable = (kind: string) => DANGERS.find((d) => d.id === kind)?.share ?? null;
const ago = (at: number, now: number) => { const m = Math.floor((now - at) / MIN); return m < 1 ? "just now" : `${m} min ago`; };
/** "Back of the train. 2 riders, last confirmed 3 min ago." Always says it's from riders, since nobody has checked it. */
export const detail = (r: Report, now: number) => `${r.car ? `${CARS.find((c) => c.id === r.car)!.title} of the train. ` : ""}${r.riders === 1 ? `Reported by 1 rider ${ago(r.seen, now)}` : `${r.riders} riders, last confirmed ${ago(r.seen, now)}`}.`;

const RIDER = /^[a-z0-9]{16,40}$/, ID = /^[a-z0-9]{8,40}$/;
/** Reads what a phone sent, or null when it's anything but one of the set choices. */
export function told(x: unknown): Told | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>; if (typeof o.rider !== "string" || !RIDER.test(o.rider)) return null;
  if (o.do === "vote") return typeof o.id === "string" && ID.test(o.id) && typeof o.still === "boolean" ? { do: "vote", id: o.id, still: o.still, rider: o.rider } : null;
  if (o.do !== "report" || typeof o.kind !== "string" || !shareable(o.kind) || typeof o.place !== "string" || o.place.length > 12) return null;
  const car = o.car === null ? null : CARS.find((c) => c.id === o.car)?.id; if (car === undefined) return null;
  return { do: "report", kind: o.kind, place: o.place, car, rider: o.rider };
}
