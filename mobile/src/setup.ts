// The shared code was written for a browser. This gives it the few browser things it uses.
import "expo-sqlite/localStorage/install";
import { NativeModules } from "react-native";

export const SITE = "https://leaveby-lac.vercel.app"; // our server: it holds the CTA key, the app never does

// A trip on screen survives the phone closing the app, but not a few hours away from it.
const LONGEST = 4 * 3600e3, KEY = (k: string) => `now.${k}`;
const tab = {
  getItem(k: string) { try { const { at, v } = JSON.parse(localStorage.getItem(KEY(k)) ?? "null"); return Date.now() - at < LONGEST ? (v as string) : null; } catch { return null; } },
  setItem(k: string, v: string) { localStorage.setItem(KEY(k), JSON.stringify({ at: Date.now(), v })); },
  removeItem(k: string) { localStorage.removeItem(KEY(k)); },
};
Object.assign(globalThis, { sessionStorage: tab });

if (!("timeout" in AbortSignal)) Object.assign(AbortSignal, { timeout: (ms: number) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; } });

/** Map data that ships inside the app: searching needs no connection. */
const PACKED: Record<string, () => unknown> = {
  "/places.json": () => require("../../public/places.json"),
  "/addresses.json": () => require("../../public/addresses.json"),
};
/** While testing, walking maps come from the Mac the app is loaded from, so changes to them can be tried before they go live. */
const MAC = __DEV__ ? new URL(NativeModules.SourceCode.getConstants().scriptURL).origin : SITE;
/** And rider reports go to the copy of the server on that Mac, so a test never reaches real riders. */
const DESK = __DEV__ ? `http://${new URL(MAC).hostname}:3210` : SITE;
const web = globalThis.fetch;
globalThis.fetch = ((to: RequestInfo | URL, init?: RequestInit) => {
  if (typeof to !== "string" || !to.startsWith("/")) return web(to, init);
  const packed = PACKED[to];
  return packed ? Promise.resolve({ ok: true, status: 200, json: async () => packed() } as Response) : web((to.startsWith("/api/reports") ? DESK : __DEV__ && to.startsWith("/walk/") ? MAC : SITE) + to, init);
}) as typeof fetch;
