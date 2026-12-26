// Live trains from CTA Train Tracker. Written from the published documentation
// (transitchicago.com/developers/ttdocs, revised Aug 2024) and checked against the real service
// on 24 Dec 2026. The key never leaves the server.
import { chicago, parseCta } from "../chicago";
import { LINE_IDS } from "../lines";
import { allowance } from "./budget";
import { network } from "./network";
import type { Arrival, LineId, TrainReport, TrainSource } from "../types";

const BASE = "https://lapi.transitchicago.com/api/1.0/";
// A host may run more than one copy of the server and each keeps its own count, so stop well short of the limit.
const DAILY_LIMIT = 100_000, STOP_AT = 45_000;

// Station times get their own share, at most about 36,000 a day, so however many are asked for, the trains on the map keep moving.
const mayAsk = allowance(1500, 24);

const used = { day: "", calls: 0 };
async function call(path: string, params: Record<string, string>) {
  const day = chicago(Date.now()).date;
  if (used.day !== day) Object.assign(used, { day, calls: 0 });
  if (++used.calls > STOP_AT) throw new Error(`Close to CTA's daily limit of ${DAILY_LIMIT} calls`);
  const query = new URLSearchParams({ ...params, outputType: "JSON", key: process.env.CTA_TRAIN_API_KEY ?? "" });
  // Commas stay readable: the feed's own examples pass route lists unescaped.
  const res = await fetch(`${BASE}${path}?${query.toString().replace(/%2C/g, ",")}`, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`CTA answered ${res.status}`);
  const body = (await res.json()).ctatt;
  if (!body || (body.errCd && body.errCd !== "0")) throw new Error(`CTA error ${body?.errCd}: ${body?.errNm}`);
  return body;
}
// The feed turns one-item lists into a bare object in places, and is loose about capitals.
const list = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const lineOf = (v: unknown): LineId | undefined => LINE_IDS.find((l) => l.toLowerCase() === String(v).toLowerCase());

/** Where a run ends, as a station id. CTA sends a platform number (sometimes 0), so look that up, then fall back to the name. */
let ends: Map<string, string> | undefined;
function endStation(line: LineId, stop: unknown, name: string): string | null {
  const net = network();
  if (!ends) {
    ends = new Map();
    for (const p of net.patterns) for (const s of p.stops) {
      const st = net.stations[s.station];
      ends.set(String(s.stop), st.id).set(st.id, st.id).set(`${p.line}|${st.name.toLowerCase()}`, st.id);
    }
  }
  if (name === "Loop") return null; // goes round and back, so it serves everything on the way
  return ends.get(String(stop)) ?? ends.get(`${line}|${name.toLowerCase()}`) ?? null;
}

type Raw = Record<string, string | null>;

export const ctaSource: TrainSource = {
  mode: "live",
  async trains() {
    const body = await call("ttpositions.aspx", { rt: LINE_IDS.map((l) => l.toLowerCase()).join(",") });
    const trains: TrainReport[] = [];
    for (const route of list<{ "@name"?: string; train?: Raw | Raw[] }>(body.route)) {
      const line = lineOf(route["@name"]);
      if (!line) continue;
      for (const t of list(route.train)) {
        const lat = Number(t.lat), lng = Number(t.lon), at = parseCta(t.prdt ?? ""), arrives = parseCta(t.arrT ?? "");
        // Timetable-only entries have no position: they are not trains we can see, so leave them off the map.
        if (!t.rn || !lat || !lng || !t.nextStaId || Number.isNaN(at) || Number.isNaN(arrives)) continue;
        trains.push({
          run: t.rn, line, dest: t.destNm ?? "", destStation: endStation(line, t.destSt, t.destNm ?? ""), nextStop: Number(t.nextStpId), nextStation: t.nextStaId,
          at, arrives, lat, lng, delayed: t.isDly === "1",
        });
      }
    }
    // The Red and Blue lines run all night, so an empty city means a broken answer: keep the last good one instead.
    if (!trains.length) throw new Error("CTA sent no trains at all");
    return { at: Date.now(), trains };
  },
  async arrivals(id) {
    if (!mayAsk(Date.now())) throw new Error("Too many station requests at once");
    const body = await call("ttarrivals.aspx", { mapid: id });
    const arrivals: Arrival[] = [];
    for (const e of list<Raw>(body.eta)) {
      const line = lineOf(e.rt), at = parseCta(e.arrT ?? "");
      if (!line || Number.isNaN(at)) continue;
      arrivals.push({
        run: e.rn ?? "", line, dest: e.destNm ?? "", destStation: endStation(line, e.destSt, e.destNm ?? ""), stop: Number(e.stpId),
        at, scheduled: e.isSch === "1", delayed: e.isDly === "1",
      });
    }
    return { at: Date.now(), station: id, arrivals: arrivals.sort((a, b) => a.at - b.at) };
  },
};
