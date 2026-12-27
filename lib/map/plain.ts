// The 'L' without our own 3D drawing: the same lines, stations and trains as simple shapes, for when a graphics chip can't manage more.
import { LINES } from "../lines";
import { type Network, type TrackPoint, trackPoint } from "../network";
import { middle } from "../motion";
import type { DrawnTrain } from "./rail-layer";

/** Lines that aren't part of the trip on screen. */
export const FADED = "#bcc6c9";
/** A stretch of coloured line. `lane` is how many line widths it sits to the right, where lines share a track. */
export type Stretch = { color: string; under: boolean; lane: number; points: [number, number][] };

/** Every track once, cut where it goes underground or changes lane. Positions are model metres. */
export function stretches(net: Network, every = 1): Stretch[] {
  const out: Stretch[] = [];
  for (const p of net.patterns) {
    let now: Stretch | null = null;
    for (let i = 0; i < p.n; i++) {
      const keep = !p.dup[i] || (i > 0 && !p.dup[i - 1]) || (i < p.n - 1 && !p.dup[i + 1]);
      if (!keep) { now = null; continue; }
      const at: [number, number] = [p.x[i], p.y[i]], under = p.under[i] === 1, lane = Math.round(p.slot[i] * 2) / 2;
      if (!now || now.under !== under || now.lane !== lane) {
        now?.points.push(at); // no gap where two stretches meet
        now = { color: LINES[p.line].color, under, lane, points: [at] }; out.push(now);
      } else if (i % every === 0 || i === p.n - 1 || (p.dup[i + 1] && p.dup[i])) now.points.push(at);
    }
  }
  return out.filter((s) => s.points.length > 1);
}
const spot = {} as TrackPoint;
export const trainSpot = (t: DrawnTrain): [number, number] => { trackPoint(t.pattern, middle(t), spot); return [spot.x, spot.y]; };
