"use client";
import { useEffect, useRef, useState } from "react";
import { LINES, lineName } from "@/lib/lines";
import type { LineId } from "@/lib/types";
import { clockFull } from "@/lib/chicago";
import { ago, CAUSES, type Cause } from "@/lib/fresh";
import { answersNow, CTA_HOURS, CTA_PHONE } from "@/lib/contact";

export function LineTag({ line, short }: { line: LineId; short?: boolean }) {
  return <span className="tag" style={{ background: LINES[line].color, color: LINES[line].ink }}>{short ? LINES[line].name : lineName(line)}</span>;
}
export function LineDots({ lines }: { lines: LineId[] }) {
  return (
    <span className="dots" role="img" aria-label={lines.map((l) => LINES[l].name).join(", ")}>
      {lines.map((l) => <i key={l} style={{ background: LINES[l].color }} />)}
    </span>
  );
}
const PATHS = {
  close: "M5 5l10 10M15 5L5 15", swap: "M6 4v11M6 4L3 7M6 4l3 3M14 16V5M14 16l-3-3M14 16l3-3", plus: "M10 4v12M4 10h12", minus: "M4 10h12",
  walk: "M11 4.500a1.300 1.300 0 1 0 0-2.600 1.300 1.300 0 0 0 0 2.600zM10.500 7L9 11.500l3 2.500 1 4M9 11.500L8 15l-2.500 3M10.500 7L7 8.500 6 11.500M10.500 7l1.500 2.500 3 1",
  spot: "M10 2v3M10 15v3M2 10h3M15 10h3M10 15a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  search: "M9 14.500a5.500 5.500 0 1 0 0-11 5.500 5.500 0 0 0 0 11zM13 13l4 4", home: "M3.500 9.500L10 4l6.500 5.500M5.500 8.500V16h9V8.500", edit: "M4 16l1-4 8.500-8.500 3 3L8 15z",
};
export function Icon({ name }: { name: keyof typeof PATHS }) {
  return <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>;
}

/** Times we can no longer vouch for. */
export function OldTimes({ why, asOf, onUpdate }: { why: Cause | "waiting"; asOf: number; onUpdate?: () => Promise<boolean> }) {
  if (why === "waiting") return <p className="more">Getting the latest times…</p>; // just woken up: nothing has failed yet
  return <p className="old" role="status"><b>{CAUSES[why].title}.</b> These times are from {clockFull(asOf)} and may have changed.{onUpdate && <> <Update asOf={asOf} onUpdate={onUpdate} /></>}</p>;
}
/** Shows that the page keeps itself up to date. */
export function Updated({ asOf, now, onUpdate }: { asOf: number; now: number; onUpdate: () => Promise<boolean> }) {
  return <div className="ago"><span>Updates by itself. Last update {ago(asOf, now)}.</span> <Update asOf={asOf} onUpdate={onUpdate} /></div>;
}
/** Asks for new times now. Everybody shares one answer from CTA for about 20 seconds, so there may be nothing newer yet, and then it says so. */
function Update({ asOf, onUpdate }: { asOf: number; onUpdate: () => Promise<boolean> }) {
  const [state, set] = useState<"" | "busy" | "same" | "new" | "failed">(""), latest = useRef(asOf), timer = useRef(0);
  useEffect(() => { latest.current = asOf; }, [asOf]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const press = async () => {
    const was = latest.current; set("busy");
    const [ok] = await Promise.all([onUpdate(), new Promise((r) => setTimeout(r, 500))]);
    set(!ok ? "failed" : latest.current - was > 1500 ? "new" : "same");
    timer.current = window.setTimeout(() => set(""), 4000); // and a rest before the next one
  };
  return <button type="button" className="update" disabled={state !== ""} onClick={press} aria-live="polite">{{ "": "Update", busy: "Updating…", same: "Already the latest", new: "Updated", failed: "Couldn't update" }[state]}</button>;
}
/** We don't know, which is not the same as no trains. The headline is the caller's: CAUSES[why].title. */
export function NoTimes({ why, asOf, now, holidays }: { why: Cause; asOf: number | null; now: number; holidays: Record<string, number> }) {
  return (
    <>
      <p className="change">{CAUSES[why].detail} This doesn&apos;t mean there are no trains.</p>
      <p className="more">{asOf !== null && <>Last updated at {clockFull(asOf)}. </>}We&apos;ll keep trying.</p>
      <AskCta now={now} holidays={holidays} />
    </>
  );
}

/** Where to ask when we can't tell. Only offers a call when somebody is there to answer. */
export function AskCta({ now, holidays }: { now: number; holidays: Record<string, number> }) {
  return answersNow(now, holidays)
    ? <p className="ask"><a href={`tel:+${CTA_PHONE.replace(/-/g, "")}`}>Call CTA to check</a><small>{CTA_PHONE}. A person answers {CTA_HOURS}.</small></p>
    : <p className="ask"><small>CTA&apos;s phone line ({CTA_PHONE}) is likely closed now. A person answers {CTA_HOURS}.</small></p>;
}
