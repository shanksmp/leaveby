// What riders tell each other about a train or station. Only set choices: no words, photos or descriptions of people.
import { DANGERS } from "./safety";

/** Which car, counted from the front, and how many the train has: "3/8". CTA's feed doesn't give a train's length, so the rider says. */
export type Car = string;
export const LENGTHS = [2, 4, 6, 8];
export const readCar = (x: unknown) => { const m = typeof x === "string" ? /^([1-8])\/([2468])$/.exec(x) : null; return m && +m[1] <= +m[2] ? { n: +m[1], of: +m[2] } : null; };
/** "Front car of 8", "Car 3 of 8 from the front". */
export const carName = (n: number, of: number) => (n === 1 ? `Front car of ${of}` : n === of ? `Last car of ${of}` : `Car ${n} of ${of} from the front`);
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
  return { id: f.id, kind: f.kind, place: f.place, car: readCar(f.car) ? f.car : null, at: f.at, seen, riders: 1 + yes.length };
}

export const shareable = (kind: string) => DANGERS.find((d) => d.id === kind)?.share ?? null;
const ago = (at: number, now: number) => { const m = Math.floor((now - at) / MIN); return m < 1 ? "just now" : `${m} min ago`; };
/** "Last car of 8. 2 riders, last confirmed 3 min ago." Always says it's from riders, since nobody has checked it. */
export const detail = (r: Report, now: number) => `${readCar(r.car) ? `${carName(readCar(r.car)!.n, readCar(r.car)!.of)}. ` : ""}${r.riders === 1 ? `Reported by 1 rider ${ago(r.seen, now)}` : `${r.riders} riders, last confirmed ${ago(r.seen, now)}`}.`;

const RIDER = /^[a-z0-9]{16,40}$/, ID = /^[a-z0-9]{8,40}$/;
/** Reads what a phone sent, or null when it's anything but one of the set choices. */
export function told(x: unknown): Told | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>; if (typeof o.rider !== "string" || !RIDER.test(o.rider)) return null;
  if (o.do === "vote") return typeof o.id === "string" && ID.test(o.id) && typeof o.still === "boolean" ? { do: "vote", id: o.id, still: o.still, rider: o.rider } : null;
  if (o.do !== "report" || typeof o.kind !== "string" || !shareable(o.kind) || typeof o.place !== "string" || o.place.length > 12) return null;
  if (o.car !== null && !readCar(o.car)) return null;
  return { do: "report", kind: o.kind, place: o.place, car: o.car as Car | null, rider: o.rider };
}
