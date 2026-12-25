// Shapes shared by the server and the browser. Everything the app knows about trains
// arrives through these two answers, whichever source (sample or live) produced them.

export type LineId = "Red" | "Blue" | "Brn" | "G" | "Org" | "P" | "Pink" | "Y";

/** One train as last reported. Positions are approximate: CTA derives them from track circuits. */
export type TrainReport = {
  run: string;
  line: LineId;
  dest: string;
  /** Station id where the run ends, when known. */
  destStation: string | null;
  /** Platform-level stop id: unique per direction, so it tells us which way the train is going. */
  nextStop: number;
  nextStation: string;
  /** When this position was worked out, and when it should reach the next station (ms). */
  at: number;
  arrives: number;
  lat: number;
  lng: number;
  delayed: boolean;
};

export type Mode = "sample" | "live";

export type Snapshot = {
  mode: Mode;
  at: number;
  /** True when the source stopped answering and this is an older answer. */
  stale: boolean;
  trains: TrainReport[];
};

export type Arrival = {
  run: string;
  line: LineId;
  dest: string;
  destStation: string | null;
  stop: number;
  at: number;
  /** From the timetable rather than a tracked train. */
  scheduled: boolean;
  delayed: boolean;
};

export type StationArrivals = { mode: Mode; at: number; /** Milliseconds since CTA gave us this, when it was sent. */ age: number; stale: boolean; station: string; arrivals: Arrival[] };

/** trouble: may affect your ride. notice: good to know. elevator: step-free access at a station. */
export type AlertKind = "trouble" | "notice" | "elevator";
export type Alert = { id: string; title: string; text: string; kind: AlertKind; since: number | null; lines: LineId[]; stations: string[] };
export type AlertList = { at: number; stale: boolean; alerts: Alert[] };

/** The one interface a data source has to provide. */
export interface TrainSource {
  mode: Mode;
  trains(): Promise<Omit<Snapshot, "mode" | "stale">>;
  arrivals(station: string): Promise<Omit<StationArrivals, "mode" | "stale" | "age">>;
}
