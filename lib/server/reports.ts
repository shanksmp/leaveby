import { createHash, randomUUID } from "node:crypto";
import { LONGEST, standing, type Filed, type Report, type ReportList, type Told } from "../reports";
import { allowance } from "./budget";

/** One small table, shared by every copy of the server. Each vote has its own entry, so two riders answering at once never undo each other. */
export type Store = { all(): Promise<Record<string, string>>; put(key: string, value: string): Promise<void>; drop(keys: string[]): Promise<void> };
const TABLE = "leaveby:reports";

/** A Redis database that is asked over https, as Vercel's marketplace ones are. */
export function redis(url: string, token: string): Store {
  const ask = async (commands: (string | number)[][]) => {
    const res = await fetch(`${url}/pipeline`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(commands), cache: "no-store", signal: AbortSignal.timeout(4e3) });
    if (!res.ok) throw new Error(`The report store answered ${res.status}`);
    const out = (await res.json()) as { result?: unknown; error?: string }[], bad = out.find((x) => x.error); if (bad) throw new Error("The report store refused");
    return out.map((x) => x.result);
  };
  return {
    async all() { const [flat] = (await ask([["HGETALL", TABLE]])) as [string[] | null]; const o: Record<string, string> = {}; for (let i = 0; i < (flat?.length ?? 0); i += 2) o[flat![i]] = flat![i + 1]; return o; },
    async put(key, value) { await ask([["HSET", TABLE, key, value], ["EXPIRE", TABLE, (2 * LONGEST) / 1000]]); }, // a quiet night clears everything
    async drop(keys) { await ask([["HDEL", TABLE, ...keys]]); },
  };
}
/** For testing on one computer. Forgotten when the server stops. */
export function memory(): Store {
  const m = new Map<string, string>();
  return { async all() { return Object.fromEntries(m); }, async put(k, v) { m.set(k, v); }, async drop(keys) { for (const k of keys) m.delete(k); } };
}

const MOST = 300, KEEP = 10e3;
/** Different for every report, so nobody reading the table can tell that two reports came from one phone. */
const mark = (id: string, rider: string) => createHash("sha256").update(`${id} ${rider}`).digest("hex").slice(0, 24);

export function desk(store: Store) {
  let last: ReportList | null = null;
  const read = async (now: number) => {
    const all = await store.all(), filed = new Map<string, Filed>(), keys = new Map<string, string[]>();
    for (const [k, v] of Object.entries(all)) { const [t, id] = k.split(":"); keys.set(id, [...(keys.get(id) ?? []), k]); if (t === "r") filed.set(id, { ...JSON.parse(v), id, votes: [] }); }
    for (const [k, v] of Object.entries(all)) { const [t, id, by] = k.split(":"); if (t === "v") filed.get(id)?.votes.push({ ...JSON.parse(v), by }); }
    const reports: Report[] = [], over: string[] = [];
    for (const [id, ks] of keys) { const f = filed.get(id), r = f && standing(f, now); if (r) reports.push(r); else over.push(...ks); }
    if (over.length) await store.drop(over);
    reports.sort((a, b) => b.seen - a.seen);
    return (last = { at: now, reports });
  };
  return {
    list: async (now = Date.now()) => (last && now - last.at < KEEP && now >= last.at ? last : read(now)),
    /** Files what a rider said and answers with the new list, or null when there's nothing it could be about. */
    async tell(t: Told, now = Date.now()): Promise<ReportList | null> {
      const { reports } = await read(now);
      const vote = (id: string, still: boolean) => store.put(`v:${id}:${mark(id, t.rider)}`, JSON.stringify({ still, at: now }));
      if (t.do === "vote") { if (!reports.some((r) => r.id === t.id)) return null; await vote(t.id, t.still); }
      else {
        const same = reports.find((r) => r.kind === t.kind && r.place === t.place); // told twice is one report, confirmed
        if (same) await vote(same.id, true);
        else { if (reports.length >= MOST) return null; const id = randomUUID().replaceAll("-", ""); await store.put(`r:${id}`, JSON.stringify({ kind: t.kind, place: t.place, car: t.car, at: now, by: mark(id, t.rider) })); }
      }
      return read(now);
    },
  };
}

/** How often one caller may write. Kept in memory only, and forgotten when there are too many to remember. */
export function gate(burst: number, perMinute: number) {
  const seen = new Map<string, (now: number) => boolean>();
  return (who: string, now = Date.now()) => { if (seen.size > 5000) seen.clear(); let a = seen.get(who); if (!a) seen.set(who, (a = allowance(burst, perMinute))); return a(now); };
}

const url = process.env.KV_REST_API_URL, token = process.env.KV_REST_API_TOKEN;
// Without a shared store, each copy of a live server would know different reports: better to have none.
const store = url && token ? redis(url, token) : process.env.NODE_ENV === "production" ? null : memory();
const kept = globalThis as { reportDesk?: ReturnType<typeof desk> | null }; // survives a code change while testing
export const reports = () => (kept.reportDesk ??= store && desk(store));
