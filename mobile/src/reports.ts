// Rider reports: what others say is happening, and telling them.
import { useCallback, useMemo, useState } from "react";
import type { Car, ReportList, Told } from "@/lib/reports";
import { usePoll } from "./host";

/** A random name for this phone, so one person counts once. It says nothing about you. */
const rider = () => {
  let id = localStorage.getItem("leaveby.rider");
  if (!id) { id = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join(""); localStorage.setItem("leaveby.rider", id); }
  return id;
};
const ask = async (told?: Told) => {
  const res = await fetch("/api/reports", { signal: AbortSignal.timeout(12e3), ...(told && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(told) }) });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body?.reports)) throw Object.assign(new Error(res.status >= 400 && res.status < 500 && body?.error ? body.error : "That didn't get through. Check your connection and try again."), { off: res.status === 404 });
  return body as ReportList;
};

export type Riders = ReturnType<typeof useRiders>;
export function useRiders() {
  const [list, setList] = useState<ReportList | null>(null), [said, setSaid] = useState<Record<string, boolean>>({});
  const keep = useCallback((x: ReportList) => setList((was) => (was && was.at > x.at ? was : x)), []); // an answer saved along the way can be older than ours
  // Old reports are worse than none: after a minute and a half without an answer they go.
  usePoll(useMemo(() => () => { ask().then(keep, (e) => setList((was) => (e.off || (was && Date.now() - was.at > 90e3) ? null : was))); }, [keep]), 30e3);
  return {
    /** False when this server doesn't share reports, or can't be reached. */ on: list !== null, all: list?.reports ?? [], said,
    tell: async (kind: string, place: string, car: Car | null) => { const x = await ask({ do: "report", kind, place, car, rider: rider() }); keep(x); const mine = x.reports.find((r) => r.kind === kind && r.place === place); if (mine) setSaid((s) => ({ ...s, [mine.id]: true })); },
    vote: async (id: string, still: boolean) => { keep(await ask({ do: "vote", id, still, rider: rider() })); setSaid((s) => ({ ...s, [id]: still })); },
  };
}
