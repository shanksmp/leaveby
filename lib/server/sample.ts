// Sample trains: CTA's real published timetable played back in real time, with a few invented
// late and missing trains so the warnings can be seen. It deliberately reports the way the live
// feed does (about every 20 seconds, rounded positions) so the map is tested on realistic data.
import timetable from "@/data/timetable.json";
import { chicago, fromChicago } from "../chicago";
import { toLngLat } from "../geo";
import { DWELL, stationToStation } from "../motion";
import { trackPoint, type Pattern, type TrackPoint } from "../network";
import type { Arrival, TrainReport, TrainSource } from "../types";
import { network } from "./network";

const { services, exceptions, profiles, trips } = timetable as unknown as {
  services: number[][]; exceptions: Record<string, [number, number][]>; profiles: number[][]; trips: number[][];
};
const BLOCK = 60; // metres: live positions are only as fine as the track circuits

type Trip = { run: string; pattern: Pattern; first: number; times: number[]; delayed: boolean };

/** Repeatable "random" number for one trip on one day. */
function chance(day: string, i: number, salt: number) {
  let h = 2166136261 ^ salt;
  for (const c of `${day}:${i}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const days = new Map<string, Trip[]>();
function tripsOn(ms: number): Trip[] {
  const c = chicago(ms);
  const cached = days.get(c.date);
  if (cached) return cached;
  const midnight = fromChicago(c.y, c.mo, c.d, 12) - 12 * 3600e3; // GTFS: noon minus twelve hours
  const running = services.map((s) => s[c.dow] === 1);
  for (const [s, on] of exceptions[c.date] ?? []) running[s] = on === 1;
  const net = network(), out: Trip[] = [];
  trips.forEach(([prof, service, start, run], i) => {
    if (!running[service] || chance(c.date, i, 1) < 0.035) return; // a few trains go missing
    const [pattern, first, ...legs] = profiles[prof];
    const late = chance(c.date, i, 2) < 0.05, slip = chance(c.date, i, 3) * (late ? 240 : 70) + (late ? 180 : 0);
    let t = midnight + (start * 30 + slip) * 1000;
    out.push({
      run: String(run).padStart(3, "0"), pattern: net.patterns[pattern], first, delayed: late,
      times: [t, ...legs.map((l) => (t += l * 30e3))],
    });
  });
  days.set(c.date, out);
  if (days.size > 3) days.delete(days.keys().next().value!);
  return out;
}
/** Today's trips plus yesterday's that run past midnight. */
const around = (now: number) => [...tripsOn(now), ...tripsOn(now - 24 * 3600e3)];

const headsign = (t: Trip, k: number) => {
  const p = t.pattern, last = t.first + t.times.length - 1;
  if (p.loop >= 0 && k <= p.loop) return { dest: "Loop", destStation: null };
  const st = network().stations[p.stops[last].station];
  return { dest: last === p.stops.length - 1 ? p.dest : st.name, destStation: st.id };
};

export const sampleSource: TrainSource = {
  mode: "sample",
  async trains() {
    const now = Date.now(), net = network(), out: TrainReport[] = [], pt = {} as TrackPoint;
    for (const t of around(now)) {
      const end = t.times[t.times.length - 1];
      if (now < t.times[0] - 60e3 || now > end) continue;
      let j = 1;
      while (j < t.times.length - 1 && now >= t.times[j]) j++;
      const a = t.pattern.stops[t.first + j - 1], b = t.pattern.stops[t.first + j];
      const leaves = t.times[j - 1], arrives = t.times[j] - DWELL * 1000;
      const s = a.s + (b.s - a.s) * stationToStation((now - leaves) / Math.max(1, arrives - leaves));
      const seen = s >= b.s - 1 ? b.s : Math.max(a.s, Math.floor(s / BLOCK) * BLOCK);
      trackPoint(t.pattern, seen, pt);
      const [lng, lat] = toLngLat(pt.x, pt.y);
      out.push({
        run: t.run, line: t.pattern.line, ...headsign(t, t.first + j), nextStop: b.stop, nextStation: net.stations[b.station].id,
        at: now, arrives, lat: +lat.toFixed(5), lng: +lng.toFixed(5), delayed: t.delayed,
      });
    }
    return { at: now, trains: out };
  },
  async arrivals(station) {
    const now = Date.now(), at = network().byId.get(station), arrivals: Arrival[] = [];
    for (const t of around(now)) {
      if (t.times[0] > now + 3600e3 || t.times[t.times.length - 1] < now) continue;
      for (let j = 0; j < t.times.length - 1; j++) { // trains ending here are no use to a rider
        const st = t.pattern.stops[t.first + j];
        if (st.station !== at || t.times[j] < now - 5e3 || t.times[j] > now + 3600e3) continue;
        arrivals.push({
          run: t.run, line: t.pattern.line, ...headsign(t, t.first + j), stop: st.stop,
          at: j ? t.times[j] - DWELL * 1000 : t.times[j], scheduled: false, delayed: t.delayed,
        });
      }
    }
    return { at: now, station, arrivals: arrivals.sort((a, b) => a.at - b.at) };
  },
};
