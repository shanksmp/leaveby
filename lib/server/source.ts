import type { AlertList, Snapshot, StationArrivals, TrainSource } from "../types";
import { loadAlerts } from "./alerts";
import { ctaSource } from "./cta";
import { sampleSource } from "./sample";
import { shared } from "./shared";

// Adding CTA_TRAIN_API_KEY on the server is the whole switch from sample to live.
const source = (): TrainSource => (process.env.CTA_TRAIN_API_KEY ? ctaSource : sampleSource);

const trains = shared(18e3, 180e3, () => source().trains());
const arrivals = shared(20e3, 180e3, (id) => source().arrivals(id));

const alerts = shared(60e3, 900e3, loadAlerts);

/** Real alerts next to made-up trains would mislead, so sample mode has none. */
export const getAlerts = async (): Promise<AlertList> => (source().mode === "live" ? alerts("all") : { at: Date.now(), stale: false, alerts: [] });
export const getSnapshot = async (): Promise<Snapshot> => ({ ...(await trains("all")), mode: source().mode });
export const getArrivals = async (id: string): Promise<StationArrivals> => { const a = await arrivals(id); return { ...a, age: Math.max(0, Date.now() - a.at), mode: source().mode }; };
