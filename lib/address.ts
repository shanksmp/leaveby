// Chicago street addresses, looked up on the device in a file of the city's own house numbers.
import { forgive, slips } from "./search";
/** A place to go to or from: a station's id, or "x,y,label" for an address (metres east and north of the Loop). */
export type PlaceId = string;
export type Address = { id: PlaceId; label: string; x: number; y: number };
type Row = [string, string, string, string, ...number[][]];
export type Street = { words: string[]; name: string; runs: number[][] };

export function readAddress(id: PlaceId): Address | null {
  const m = /^(-?\d+),(-?\d+),(.{3,80})$/.exec(id);
  return m ? { id, label: m[3], x: +m[1], y: +m[2] } : null;
}

const title = (s: string) => s.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
export const readStreets = (rows: Row[]): Street[] => rows.map(([d, n, t, x, ...runs]) => ({
  words: `${d} ${n} ${/\s/.test(n) ? n.replace(/\s+/g, "") : ""} ${t} ${x}`.toLowerCase().split(/\s+/).filter(Boolean), name: [d, title(n), title(t), x].filter(Boolean).join(" "),
  runs: runs.map((r) => { const q = [0, 0, 0]; return r.map((v, i) => (q[i % 3] += v)); }),
}));

const SHORT: Record<string, string> = { north: "n", south: "s", east: "e", west: "w", street: "st", avenue: "ave", av: "ave", boulevard: "blvd", drive: "dr", road: "rd", place: "pl", court: "ct", parkway: "pkwy", lane: "ln", terrace: "ter", highway: "hwy", plaza: "plz", square: "sq", saint: "st", expressway: "expy" };
/** "233s wacker" is "233 s wacker". Numbered streets such as 21st and 35th stay whole. */
const apart = (q: string) => q.replace(/^(\s*\d+)(?!(?:st|nd|rd|th)\b)([nsew])/i, "$1 $2");
/** Does this look like someone typing an address, and not a station such as "35th"? */
export const looksLikeAddress = (q: string) => /^\s*\d+\s+\S/.test(apart(q));

/** The number's position along the street, or null if the street has no such number. */
function along(s: Street, n: number): [number, number] | null {
  let best = 24, at: [number, number] | null = null; // numbers skip between blocks: allow a short step past the end of a run
  for (const r of s.runs) for (let i = 0; i + 3 < r.length; i += 3) {
    const [a, b] = [r[i], r[i + 3]], off = n < a ? a - n : n > b ? n - b : 0;
    if (off < best) { best = off; const u = b > a ? Math.max(0, Math.min(1, (n - a) / (b - a))) : 0; at = [r[i + 1] + u * (r[i + 4] - r[i + 1]), r[i + 2] + u * (r[i + 5] - r[i + 2])]; }
    if (!best) return at;
  }
  return at;
}

export function findAddresses(streets: Street[], query: string, most = 60): Address[] {
  const m = /^\s*(\d{1,5})\s+(.*)$/.exec(apart(query).toLowerCase().split(",")[0].replace(/[’‘`]/g, "'").replace(/[#.]/g, " ").replace(/\b(apt|unit|suite|ste|fl|floor)\b.*$/, "").replace(/\bchicago\b(\s+(il|illinois))?(\s+\d{5})?.*$/, (s) => (/^chicago (ave|avenue)/.test(s) ? s : "")));
  if (!m) return [];
  const n = +m[1], typed = m[2].split(/[^a-z0-9']+/).filter(Boolean), hits: { score: number; a: Address }[] = [];
  if (!n || !typed.length) return [];
  const types = new Set(Object.values(SHORT)), bare = typed.filter((w, k) => !k || !types.has(SHORT[w] ?? w));
  const search = (typed: string[], loose = false) => { for (const s of streets) {
    let score = 0;
    const ok = typed.every((w, k) => {
      const whole = s.words.some((t) => t === w || t === SHORT[w]); if (whole) { score += 2; return true; }
      if (loose && !types.has(SHORT[w] ?? w)) { // a spelling mistake in the street's name
        const most = forgive(w), n = Math.min(...s.words.map((t) => (t.length < 4 ? 99 : slips(w, t, most) + Number(w[0] !== t[0]) / 2)));
        if (n <= most) { score -= n; return true; }
      }
      return (k === typed.length - 1 || w.length > 2 || /^[^nsew]$/.test(w)) && s.words.some((t) => t.startsWith(w)); // the last word may be half typed
    });
    if (!ok) continue;
    const at = along(s, n); if (!at) continue;
    const label = `${n} ${s.name}`, x = Math.round(at[0]), y = Math.round(at[1]);
    hits.push({ score: score - s.words.length / 4, a: { id: `${x},${y},${label}`, label, x, y } });
  } };
  search(typed);
  if (!hits.length && bare.length < typed.length) search(bare); // "Broadway St" is just Broadway, and Ridge is a Boulevard
  const stuck = /^([nsew])([a-z0-9]{3,})$/.exec(typed[0]); // "233 swacker"
  if (!hits.length && stuck) search([stuck[1], stuck[2], ...typed.slice(1)]);
  if (!hits.length) search(typed, true);
  if (!hits.length && bare.length < typed.length) search(bare, true);
  return hits.sort((p, q) => q.score - p.score || Math.hypot(p.a.x, p.a.y) - Math.hypot(q.a.x, q.a.y)).slice(0, most).map((h) => h.a);
}

let file: Promise<Street[]> | null = null;
/** Fetched the first time someone types a house number. */
export function loadStreets(): Promise<Street[]> {
  return (file ??= fetch("/addresses.json", { signal: AbortSignal.timeout(12e3) }).then((r) => { if (!r.ok) throw new Error(`addresses ${r.status}`); return r.json(); }).then(readStreets).catch((e) => { file = null; throw e; }));
}
