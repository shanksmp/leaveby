// Finding a station from what people really type: no apostrophes, half words, and spelling mistakes.
import { LINES } from "./lines";
import type { Network } from "./network";
import { branchOf } from "./start";

/** Small letters and numbers only. Apostrophes vanish ("O'Hare" is "ohare"); other marks become spaces. */
export const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f'’‘`´]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Letters to change, add, drop or swap to turn `typed` into `word`, or into its beginning if it may be half typed. Stops counting past `most`. */
export function slips(typed: string, word: string, most: number, half = false): number {
  if (!half && Math.abs(typed.length - word.length) > most) return most + 1;
  let before: number[] = [], row = Array.from({ length: word.length + 1 }, (_, j) => j);
  for (let i = 1; i <= typed.length; i++) {
    const next = [i];
    for (let j = 1; j <= word.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(typed[i - 1] !== word[j - 1]));
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    before = row; row = next;
  }
  return Math.min(most + 1, half ? Math.min(...row) : row[word.length]);
}
/** How many slips to forgive. Never in numbers: 47th is not a misspelt 43rd. */
export const forgive = (w: string) => (/\d/.test(w) || w.length < 4 ? 0 : w.length < 7 ? 1 : 2);

const ALSO: Record<string, string> = { "O'Hare": "airport ord", Midway: "airport mdw" };
const FILLER = new Set(["station", "stop", "airport", "the", "chicago", "cta", "l", "line", "lines"]);

/** Stations that fit, best first. `close` means nothing fits as typed, and these are the nearest spellings. */
export function findStations(net: Network, query: string): { found: Network["stations"]; close: boolean } {
  const typed = plain(query).split(" ").filter(Boolean), all = net.stations.map((s) => {
    const name = plain(s.name); return { s, name, joined: name.replace(/ /g, ""), words: plain(`${s.name} ${ALSO[s.name] ?? ""} ${s.lines.map((l) => LINES[l].name).join(" ")}`).split(" "),
      branch: plain(branchOf(s.id) ?? "").split(" ").filter(Boolean) };
  });
  const exact = (words: string[]) => {
    const joined = words.join("");
    return all.filter((a) => (words.every((w) => [...a.words, ...a.branch].some((t) => t.startsWith(w))) && (!words.length || !a.branch.length || words.some((w) => a.words.some((t) => t.startsWith(w))))) || (joined.length > 2 && a.joined.startsWith(joined)) || (joined.length > 4 && a.joined.includes(joined)))
      .map((a) => ({ a, late: Number(!a.name.startsWith(words[0] ?? "") && !a.joined.startsWith(joined)) })).sort((p, q) => p.late - q.late).map(({ a }) => a.s);
  };
  const core = typed.filter((w) => !FILLER.has(w));
  let found = exact(typed); if (!found.length && core.length && core.length < typed.length) found = exact(core);
  if (found.length || !core.length) return { found, close: false };
  const joined = core.join(""), near = all.map((a) => {
    let cost = 0;
    for (const [k, w] of core.entries()) { const most = forgive(w); cost += Math.min(...a.words.map((t) => { const n = slips(w, t, most, k === core.length - 1); return n > most ? 99 : n + Number(w[0] !== t[0]) / 2; })); }
    if (slips(core[0], a.words[0], 2, core.length === 1) > forgive(core[0])) cost += 0.2; // names that start with it come first
    const most = forgive(joined), whole = slips(joined, a.joined, most);
    return { s: a.s, cost: Math.min(cost, whole > most ? 99 : whole) };
  }).filter((n) => n.cost < 99).sort((p, q) => p.cost - q.cost);
  return { found: near.filter((n) => n.cost <= near[0].cost + 0.5).slice(0, 6).map((n) => n.s), close: near.length > 0 };
}
