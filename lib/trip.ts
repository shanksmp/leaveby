export type Trip = { home: string; work: string; homeWalk: number; workWalk: number };
const KEY = "leaveby.trip.v1"; // trips saved under the app's first name, Elbound, are still read

/** Saved on this device only: there are no accounts. */
export function loadTrip(valid: (id: string) => boolean): Trip | null {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem("elbound.trip.v1") ?? "null") as Trip | null;
    if (!t || !valid(t.home) || !valid(t.work)) return null;
    const mins = (n: unknown) => Math.max(0, Math.min(45, Math.round(Number(n)) || 0));
    return { home: t.home, work: t.work, homeWalk: mins(t.homeWalk), workWalk: mins(t.workWalk) };
  } catch { return null; }
}
export function saveTrip(t: Trip | null) {
  try { if (t) localStorage.setItem(KEY, JSON.stringify(t)); else localStorage.removeItem(KEY); localStorage.removeItem("elbound.trip.v1"); } catch { /* private browsing: works until the tab closes */ }
}
