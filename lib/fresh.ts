// How far to trust the train times we hold. "We can't tell" must never look like "no trains".
import type { StationArrivals } from "./types";

/** Times are renewed about every 20 seconds, so by OLD something is wrong and we say so. By EXPIRED, trains have moved too far to plan with. */
export const OLD = 75e3, EXPIRED = 180e3;

/** Who we've lost touch with. Each reads differently to a rider, and none of them means "no trains". */
export type Cause = "offline" | "cta" | "leaveby";
export const CAUSES: Record<Cause, { title: string; detail: string }> = {
  offline: { title: "You're offline", detail: "Train times need a connection." },
  cta: { title: "CTA isn't responding", detail: "Their live times aren't reaching us right now." },
  leaveby: { title: "Can't reach Leaveby", detail: "Your connection may be weak, or the problem may be ours." },
};
export class Lost extends Error { why: Cause; constructor(why: Cause) { super(CAUSES[why].title); this.why = why; } }

/** One station's times. `asOf`: when CTA last gave them, by this device's clock. `failed`: why the latest try didn't work, or null if it did. */
export type Feed = { data: StationArrivals | null; asOf: number | null; failed: Cause | null };
export const NOTHING: Feed = { data: null, asOf: null, failed: null };

export function received(was: Feed, d: StationArrivals, now: number): Feed {
  const age = d.age || 0, asOf = now - age; // the server says how old its copy is, so a wrong clock on this device doesn't matter
  const failed = age >= OLD ? "cta" : null;
  return was.asOf !== null && was.asOf > asOf ? { ...was, failed } : { data: d, asOf, failed }; // answers can arrive out of order
}
/** A failed try keeps what we had, but remembers that it failed. */
export const missed = (was: Feed, why: Cause): Feed => ({ ...was, failed: why });

/** What may be used now. Expired times are withheld; when they were last good is not. Offline counts as old at once: nothing newer can arrive. */
export function usable(f: Feed, now: number): Feed & { old: boolean } {
  const age = f.asOf === null ? Infinity : now - f.asOf;
  return { ...f, data: age < EXPIRED ? f.data : null, old: age >= OLD || f.failed === "offline" };
}

/** Why there are no times to show, or null if there are, or if we're still asking. An old list that has run dry counts as not knowing. */
export function blind(f: Feed & { old: boolean }, empty: boolean): Cause | null {
  if (!f.data) return f.failed;
  return empty && f.old ? f.failed : null;
}
/** "12 sec ago", for the line that shows the times are alive. */
export const ago = (asOf: number, now: number) => { const s = Math.max(0, Math.round((now - asOf) / 1000)); return s < 5 ? "just now" : s < 60 ? `${s} sec ago` : `${Math.floor(s / 60)} min ago`; };
