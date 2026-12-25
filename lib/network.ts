import type { LineId } from "./types";

export type Station = {
  id: string; name: string; lines: LineId[];
  x: number; y: number; z: number; a: number;
  under: number; wide: number; step: number;
};
export type PatternStop = { station: number; stop: number; s: number; leg: number };

/** One end-to-end route of a line in one direction, as a finely sampled track. */
export type Pattern = {
  index: number; line: LineId; dest: string; n: number;
  /** Metres between samples, and total length. */
  step: number; len: number;
  x: Float32Array; y: Float32Array; z: Float32Array;
  slot: Float32Array; count: Float32Array; wide: Float32Array;
  under: Uint8Array; dup: Uint8Array; lead: Uint8Array;
  stops: PatternStop[];
  /** Last stop at which the train still says "Loop", or -1. */
  loop: number;
  /** Trains per hour: [weekday, Saturday, Sunday][hour]. */
  freq: number[][];
  /** When trains call: [weekday, Saturday, Sunday][stop], as first, last, first, last... in minutes after midnight, past 1440 for the small hours. */
  hours: number[][][];
};
export type Network = {
  stations: Station[]; byId: Map<string, number>; patterns: Pattern[];
  walks: [number, number][]; holidays: Record<string, number>;
};

type RawPattern = {
  line: string; dest: string; n: number; len: number; loop: number; freq: number[][]; hours: number[][][]; stops: number[][];
} & Record<"x" | "y" | "z" | "slot" | "count" | "wide" | "under" | "dup" | "lead", number[]>;
export type RawNetwork = {
  step: number; stations: Station[]; walks: number[][]; holidays: Record<string, number>; patterns: RawPattern[];
};

const undelta = (a: number[]) => { let s = 0; return a.map((v) => (s += v)); };

export function decodeNetwork(raw: RawNetwork): Network {
  const tenths = (a: number[]) => Float32Array.from(undelta(a), (v) => v / 10);
  const patterns = raw.patterns.map((p, index): Pattern => {
    const step = p.len / (p.n - 1);
    return {
      index, line: p.line as LineId, dest: p.dest, n: p.n, step, len: p.len, loop: p.loop, freq: p.freq, hours: p.hours,
      x: tenths(undelta(p.x)), y: tenths(undelta(p.y)), z: tenths(p.z),
      slot: tenths(p.slot), count: tenths(p.count), wide: tenths(p.wide),
      under: Uint8Array.from(undelta(p.under)), dup: Uint8Array.from(undelta(p.dup)), lead: Uint8Array.from(undelta(p.lead)),
      stops: p.stops.map(([station, stop, at, leg]) => ({ station, stop, s: at * step, leg })),
    };
  });
  return {
    stations: raw.stations, byId: new Map(raw.stations.map((s, i) => [s.id, i])), patterns,
    walks: raw.walks.filter(([a, b]) => a !== b) as [number, number][], holidays: raw.holidays,
  };
}

export type TrackPoint = { x: number; y: number; z: number; dx: number; dy: number; wide: number; under: boolean };

/** Position `s` metres along a pattern. Always a point on the track, never between tracks. */
export function trackPoint(p: Pattern, s: number, out: TrackPoint): TrackPoint {
  const f = Math.max(0, Math.min(p.n - 1.0001, s / p.step)), i = Math.floor(f), u = f - i;
  const x0 = p.x[i], y0 = p.y[i], x1 = p.x[i + 1], y1 = p.y[i + 1];
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  out.x = x0 + (x1 - x0) * u; out.y = y0 + (y1 - y0) * u;
  out.z = p.z[i] + (p.z[i + 1] - p.z[i]) * u;
  out.wide = p.wide[i] + (p.wide[i + 1] - p.wide[i]) * u;
  out.dx = (x1 - x0) / l; out.dy = (y1 - y0) / l; out.under = p.under[i] === 1;
  return out;
}

/** Closest point of the track to (x, y), searching only between two distances along it. */
export function projectOnTrack(p: Pattern, x: number, y: number, from: number, to: number) {
  const a = Math.max(0, Math.floor(from / p.step)), b = Math.min(p.n - 2, Math.ceil(to / p.step));
  let best = Infinity, s = from;
  for (let i = a; i <= b; i++) {
    const dx = p.x[i + 1] - p.x[i], dy = p.y[i + 1] - p.y[i];
    const u = Math.max(0, Math.min(1, ((x - p.x[i]) * dx + (y - p.y[i]) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(p.x[i] + dx * u - x, p.y[i] + dy * u - y);
    if (d < best) { best = d; s = (i + u) * p.step; }
  }
  return { s: Math.max(from, Math.min(to, s)), off: best };
}
