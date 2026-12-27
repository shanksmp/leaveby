// Named places in Chicago (stadiums, museums, parks, restaurants...), looked up on the device in a file made from OpenStreetMap and the city's licenses.
import type { Address } from "./address";
import { forgive, plain, slips } from "./search";

type Row = [string, number, number, string, string, number];
/** `names` holds the name and any others it goes by; `words` adds what kind of place it is, so "soldier field stadium" fits too; `area` is its street and nearest station, to tell branches apart. */
export type Place = { name: string; x: number; y: number; note: string; names: string[]; words: string[]; area(): string[]; rank: number };
/** A place picked from the list travels as an address does: a point and a label. */
export type Found = Address & { note: string };

const FILLER = new Set(["the", "chicago", "at", "of", "in", "and", "il", "illinois"]);
export const readPlaces = (rows: Row[], stations: { name: string; x: number; y: number }[] = []): Place[] => rows.map(([name, x, y, note, also, rank]) => {
  const names = [name, ...also.split("|")].map((n) => plain(n).replace(/^the /, "")).filter(Boolean);
  return { name, x, y, note, names, area: () => { // worked out only for the few places whose name fits: doing it for all would freeze a phone
    let near = "", best = 1500; for (const s of stations) { const d = Math.hypot(s.x - x, s.y - y); if (d < best) { best = d; near = s.name; } }
    return plain(`${note.split(",").slice(1).join(" ")} ${near}`).split(" ").filter((w) => w.length > 2);
  }, words: [...new Set(`${names.join(" ")} ${plain(note.split(",")[0])}`.split(" "))], rank };
});

/** Fewer than three letters could be anything. */
export const looksLikePlace = (q: string) => /[a-z]/.test(plain(q)) && plain(q).length > 2;

/** Places that fit, best first. `close` means nothing fits as typed, and these are the nearest spellings. */
export function findPlaces(places: Place[], query: string, most = 8): { found: Found[]; close: boolean } {
  const all = plain(query).split(" ").filter(Boolean), core = all.filter((w) => !FILLER.has(w));
  if (!looksLikePlace(query) || !core.length) return { found: [], close: false };
  const give = (hits: { p: Place; score: number }[], close: boolean) => ({
    close: close && hits.length > 0,
    found: hits.sort((a, b) => b.score - a.score || Math.hypot(a.p.x, a.p.y) - Math.hypot(b.p.x, b.p.y)).slice(0, most).map(({ p }) => ({ id: `${p.x},${p.y},${p.name}`, label: p.name, x: p.x, y: p.y, note: p.note })),
  });
  const whole = all.join(" ").replace(/^the /, ""), joined = core.join("");
  const starts = (list: string[], w: string) => list.some((t) => t.startsWith(w));
  /** The name first, then perhaps where: "mango mango china town", "starbucks 35th". */
  const where = (p: Place) => { let k = 0; while (k < core.length && starts(p.words, core[k])) k++; const left = core.slice(k); if (!k || !left.length) return false; const area = p.area(); return left.every((w) => starts(area, w)) || (left.length > 1 && starts(area, left.join(""))); };
  const hits = places.flatMap((p) => {
    const fits = core.every((w) => starts(p.words, w)) || where(p) || (joined.length > 4 && p.names.some((n) => n.replace(/ /g, "").startsWith(joined)));
    return fits ? [{ p, score: p.rank + (p.names.includes(whole) ? 6 : p.names.some((n) => n.startsWith(whole)) ? 2 : 0) }] : [];
  });
  if (hits.length) return give(hits, false);
  const seen = core.map(() => new Map<string, number>()); // most words turn up in many names: measure each once
  const slip = (k: number, t: string) => { let n = seen[k].get(t); if (n === undefined) { const w = core[k], max = forgive(w), s = slips(w, t, max, k === core.length - 1); seen[k].set(t, (n = s > max ? 99 : s + Number(w[0] !== t[0]) / 2)); } return n; };
  const near = places.flatMap((p) => {
    let cost = 0;
    for (let k = 0; k < core.length; k++) { let n = 99; for (const t of p.words) n = Math.min(n, slip(k, t)); if ((cost += n) >= 99) return []; }
    return [{ p, cost }];
  }), best = Math.min(...near.map((n) => n.cost));
  return give(near.filter((n) => n.cost <= best + 0.5).map(({ p, cost }) => ({ p, score: p.rank - cost * 2 })), true);
}

let file: Promise<Place[]> | null = null;
/** Fetched the first time someone types a name. */
export function loadPlaces(stations: { name: string; x: number; y: number }[]): Promise<Place[]> {
  return (file ??= fetch("/places.json", { signal: AbortSignal.timeout(12e3) }).then((r) => { if (!r.ok) throw new Error(`places ${r.status}`); return r.json(); }).then((rows) => readPlaces(rows, stations)).catch((e) => { file = null; throw e; }));
}
