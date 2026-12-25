"use client";
import { clock, clockFull } from "@/lib/chicago";
import { LINES, lineName } from "@/lib/lines";
import type { Alert } from "@/lib/types";
import type { Network } from "@/lib/network";
import { changes, SPARE, type Answer } from "@/lib/plan";
import { doorAt, placeAt, type Plan } from "@/lib/start";
import type { Places } from "@/lib/trip";
import type { Relevant } from "@/lib/alerts";
import { AlertRow } from "./Alerts";
import { CAUSES, type Cause } from "@/lib/fresh";
import { AskCta, Icon, NoTimes, OldTimes, Updated } from "./bits";

export default function CommuteSign({ net, now, from, to, walk, places, result, asOf, old, lost, problem, alerts, around, checked, onFlip, onEdit, onEnd, onSave, onRide, onAlerts, onWalk, off, other, onSwitch }: {
  net: Network; now: number; /** The start station, once we know it. */ from: string | null; to: string; /** Minutes on foot, or null when starting at the station. */ walk: number | null; places: Places; result: Answer | null; /** When these times were good, and what went wrong if that is too long ago to stay quiet about. */ asOf: number | null; old: Cause | "waiting" | null; /** Why we have no times at all. */ lost: Cause | null; problem: string | null;
  /** CTA alerts that touch this trip, and whether we managed to ask. */
  alerts: Relevant; /** Trouble this answer steers around. */ around: Alert[]; checked: "yes" | "waiting" | "failed";
  onFlip(): void; onEdit(): void; onEnd(): void; onSave(as: "home" | "work"): void; onRide(run: string): void; onAlerts(): void; /** Null when there is no way to show. */ onWalk: (() => void) | null; /** For an address: where to get off, the walk from there, and when you'd be at the door. */ off: { station: string; walk: number | null; door: number } | null;
  /** A clearly better way from another station. Offered, never forced: you may be walking already. */ other: { plan: Plan; why: "faster" | "trouble" } | null; onSwitch(): void;
}) {
  const name = (id: string) => placeAt(net, id).name;
  const go = result?.kind === "go" ? result : null, a = go?.option.arrival;
  const next = [...new Set(go?.later.map((o) => clock(o.board)))].filter((t) => !a || t !== clock(a.at));
  const calm = go?.level === "ok";
  // "Running normally" is a promise, so it needs both the trains and CTA's alerts to agree.
  // A timetable time is a plan, not a sighting.
  const planned = calm && a?.scheduled;
  const status = !calm ? go?.status : planned ? "Timetable time. This train isn't being tracked yet." : checked === "yes" ? "Running normally." : checked === "failed" ? "Trains look on time, but CTA's alerts can't be checked right now." : "Trains look on time.";
  const trouble = alerts.trouble.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} />);
  return (
    <section className="sign" aria-label="Your trip" style={{ "--line": a ? LINES[a.line].color : "#4a5d67" } as React.CSSProperties}>
      <header>
        <p><b>To {name(to)}{to === places.home ? " (home)" : to === places.work ? " (work)" : ""}</b>
          {from && <span>{walk === null ? `Starting at ${name(from)}` : `${onWalk ? "" : "About "}${walk} min walk to ${name(from)}`}</span>}</p>
        {from && <button className="round" onClick={onFlip} aria-label="Show the way back"><Icon name="swap" /></button>}
        {onWalk && <button className="round" onClick={onWalk} aria-label="Walking directions" title="Walking directions"><Icon name="walk" /></button>}
        <button className="round" onClick={onEdit} aria-label="Change trip"><Icon name="edit" /></button>
        <button className="round" onClick={onEnd} aria-label="End trip"><Icon name="close" /></button>
      </header>
      {go && a ? (
        <>
          <p className="leave">
            {go.leaveIn > 0 ? <>{walk === null ? "Train in" : "Leave in"} <strong>{go.leaveIn}</strong> min</> : <strong className="now">{walk === null ? "Train due" : "Leave now"}</strong>}
          </p>
          <button className="train" onClick={() => onRide(`${a.line}-${a.run}`)} title="Show this train on the map">
            <span><b>{lineName(a.line)}</b> to {a.dest}</span><time>{clock(a.at)}</time>
          </button>
          {trouble}
          {old && asOf !== null && <OldTimes why={old} asOf={asOf} />}
          {(!calm || planned || !trouble.length) && !(old && calm && !planned) && <p className={`status ${planned ? "" : go.level}`}>{status}</p>}
          {changes(net, go.option.route, go.option.links).map((c) => <p key={c.text} className="change">{c.text}{c.link ? <>, <b>{clock(c.link.at)}</b>{c.link.scheduled && " by the timetable"}</> : null}.</p>)}
          {off && <p className="change">Get off at {name(off.station)}, then walk {off.walk} min.</p>}
          {around.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} lead="Going around: " />)}
          {alerts.elevators.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} />)}
          <p className="more">
            {off ? <>You&apos;d be at {name(to)} about {clockFull(off.door)}.</> : <>You&apos;d arrive at {name(to)} about {clockFull(go.option.reach)}.</>}{walk !== null && go.leaveIn > 0 && <> &quot;Leave in&quot; allows for the walk and {SPARE} spare minutes.</>}
          </p>
          {next.length > 0 && <p className="more">If you miss it, the next {next.length > 1 ? "trains leave" : "train leaves"} at {next.join(", ")}.</p>}
          {!old && asOf !== null && <Updated asOf={asOf} now={now} />}
        </>
      ) : (
        lost && !problem ? (
          <>
            <p className="leave unsure">{CAUSES[lost].title}</p>
            <NoTimes why={lost} asOf={asOf} now={now} holidays={net.holidays} />
            {trouble}
          </>
        ) : result?.kind === "none" && result.unsure && !problem ? (
          <>
            <p className="leave unsure">Can&apos;t confirm a train yet</p>
            <p className="change">{result.reason}</p>
            {result.unsure.arriving.length > 0 && from && <p className="more">{lineName(result.unsure.line)} trains due to arrive at {name(from)}: {result.unsure.arriving.map((t) => clock(t)).join(", ")}. CTA doesn&apos;t say when they leave again.</p>}
            {trouble}
            <AskCta now={now} holidays={net.holidays} />
          </>
        ) : <><p className="waiting">{problem ?? (result?.kind === "none" ? result.reason : "Checking the next trains…")}</p>{trouble}</>
      )}
      {other?.plan.result?.kind === "go" && (
        <p className="other"><span><b>{other.why === "faster" ? "Faster now" : "Avoids the trouble"}:</b> {lineName(other.plan.result.option.arrival.line)} from {name(other.plan.start.station)}, {other.plan.start.walk} min walk. {off ? "At the door" : "Arrive"} about {clockFull(doorAt(other.plan))}.</span> <button className="link" onClick={onSwitch}>Switch</button></p>
      )}
      {to !== places.home && to !== places.work && (
        <p className="keep">Go here often? Save as <button className="link" onClick={() => onSave("home")}>Home</button> or <button className="link" onClick={() => onSave("work")}>Work</button></p>
      )}
    </section>
  );
}
