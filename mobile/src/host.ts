// What the shared trip logic needs from a phone.
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import * as Location from "expo-location";
import type { Fix } from "@/lib/guide";
import { Lost } from "@/lib/fresh";
import { spotAt, type Spot } from "@/lib/start";
import type { Host } from "@/lib/use-trip";

const POLL = 20e3;

export async function getJson<T>(url: string): Promise<T> {
  // No answer at all nearly always means no connection. A weak one gives up after 12 seconds.
  const res = await fetch(url, { signal: AbortSignal.timeout(12e3) }).catch((e: Error) => { throw new Lost(/abort|timeout|timed out/i.test(`${e.name} ${e.message}`) ? "leaveby" : "offline"); });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Lost(res.status === 503 && body?.error ? "cta" : "leaveby");
  return body as T;
}

/** Asks the phone where we are. The answer stays in the app. */
export async function locate(): Promise<Spot> {
  const { granted } = await Location.requestForegroundPermissionsAsync();
  if (!granted) throw new Error("Location is turned off for Leaveby. Pick your start station instead.");
  let late = 0;
  const at = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
    new Promise<never>((_, no) => { late = setTimeout(() => no(new Error("late")), 12e3) as unknown as number; }),
  ]).catch(() => { throw new Error("Couldn't find where you are. Pick your start station instead."); }).finally(() => clearTimeout(late));
  if ((at.coords.accuracy ?? 0) > 1500) throw new Error("Your location is too rough to find your nearest station. Pick your start station instead.");
  return spotAt(at.coords.longitude, at.coords.latitude);
}

/** Where the phone is, every few steps, while `on`. Null until it's known. Stops with the app off screen. */
export function useFollow(on: boolean): Fix | null {
  const [at, set] = useState<Fix | null>(null), [awake, setAwake] = useState(true);
  useEffect(() => { const w = AppState.addEventListener("change", (s) => setAwake(s !== "background")); return () => w.remove(); }, []);
  useEffect(() => {
    if (!on || !awake) return;
    let watch: Location.LocationSubscription | null = null, over = false;
    // Never asks: a trip from where you are has asked already, and one from a station works without.
    Location.getForegroundPermissionsAsync().then(async ({ granted }) => {
      if (!granted || over) return;
      const w = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 3, timeInterval: 1000 }, ({ coords: p }) => { if ((p.accuracy ?? 0) <= 65) set({ ...spotAt(p.longitude, p.latitude), within: p.accuracy ?? undefined }); });
      if (over) w.remove(); else watch = w;
    }).catch((e) => console.warn("[follow]", e));
    return () => { over = true; watch?.remove(); set(null); };
  }, [on, awake]);
  return at;
}

/** Tells `turn` which way the phone is facing, in degrees from north, while `on`. Null when its compass can't say. */
export function useFacing(on: boolean, turn: (degrees: number | null) => void) {
  const told = useRef(turn); told.current = turn;
  useEffect(() => {
    if (!on) return;
    let watch: Location.LocationSubscription | null = null, over = false, last: number | null = null, at = 0;
    Location.getForegroundPermissionsAsync().then(async ({ granted }) => {
      if (!granted || over) return;
      const w = await Location.watchHeadingAsync((h) => {
        const north = h.trueHeading >= 0 ? h.trueHeading : h.magHeading - 4, now = h.accuracy >= 1 && h.magHeading >= 0 ? (north + 360) % 360 : null; // in Chicago a compass points about 4 degrees west of true north
        if (now === null ? last === null : last !== null && (Date.now() - at < 80 || Math.abs(((now - last + 540) % 360) - 180) < 2)) return;
        last = now; at = Date.now(); told.current(now);
      });
      if (over) w.remove(); else watch = w;
    }).catch((e) => console.warn("[compass]", e));
    return () => { over = true; watch?.remove(); told.current(null); };
  }, [on]);
}

/** Calls `fn` now and then every `every` ms while the app is on screen, and at once when it comes back. */
export function usePoll(fn: (() => void) | null, every = POLL) {
  useEffect(() => {
    if (!fn) return;
    let last = 0; const go = () => { last = Date.now(); fn(); }, on = () => AppState.currentState !== "background";
    go();
    const t = setInterval(() => { if (on() && Date.now() - last >= every) go(); }, 1000);
    const wake = AppState.addEventListener("change", (s) => { if (s === "active" && Date.now() - last > 2000) go(); });
    return () => { clearInterval(t); wake.remove(); };
  }, [fn, every]);
}

export const HOST: Host = { getJson, locate, usePoll };
