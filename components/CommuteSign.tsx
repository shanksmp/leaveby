"use client";
import { clock, clockFull } from "@/lib/chicago";
import { LINES, lineName } from "@/lib/lines";
import type { Alert } from "@/lib/types";
import type { Network } from "@/lib/network";
import { changes, SPARE, type Answer } from "@/lib/plan";
import type { Relevant } from "@/lib/alerts";
import { AlertRow } from "./Alerts";
import { Icon } from "./bits";

export default function CommuteSign({ net, from, to, going, result, problem, alerts, around, checked, onFlip, onEdit, onRide, onAlerts }: {
  net: Network; from: string; to: string; going: "work" | "home"; result: Answer | null; problem: string | null;
  /** CTA alerts that touch this trip, and whether we managed to ask. */
  alerts: Relevant; /** Trouble this answer steers around. */ around: Alert[]; checked: "yes" | "waiting" | "failed";
  onFlip(): void; onEdit(): void; onRide(run: string): void; onAlerts(): void;
}) {
  const name = (id: string) => net.stations[net.byId.get(id)!].name;
  const go = result?.kind === "go" ? result : null, a = go?.option.arrival;
  const calm = go?.level === "ok";
  // "Running normally" is a promise, so it needs both the trains and CTA's alerts to agree.
  // A timetable time is a plan, not a sighting.
  const planned = calm && a?.scheduled;
  const status = !calm ? go?.status : planned ? "Timetable time. This train isn't being tracked yet." : checked === "yes" ? "Running normally." : checked === "failed" ? "Trains look on time, but CTA's alerts can't be checked right now." : "Trains look on time.";
  const trouble = alerts.trouble.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} />);
  return (
    <section className="sign" aria-label="Your commute" style={{ "--line": a ? LINES[a.line].color : "#4a5d67" } as React.CSSProperties}>
      <header>
        <p><b>{going === "work" ? "To work" : "Heading home"}</b><span>{name(from)} to {name(to)}</span></p>
        <button className="round" onClick={onFlip} aria-label={going === "work" ? "Show the trip home" : "Show the trip to work"}><Icon name="swap" /></button>
        <button className="round" onClick={onEdit} aria-label="Edit trip"><Icon name="edit" /></button>
      </header>
      {go && a ? (
        <>
          <p className="leave">
            {go.leaveIn > 0 ? <>Leave in <strong>{go.leaveIn}</strong> min</> : <strong className="now">Leave now</strong>}
          </p>
          <button className="train" onClick={() => onRide(`${a.line}-${a.run}`)} title="Show this train on the map">
            <span><b>{lineName(a.line)}</b> to {a.dest}</span><time>{clock(a.at)}</time>
          </button>
          {trouble}
          {(!calm || planned || !trouble.length) && <p className={`status ${planned ? "" : go.level}`}>{status}</p>}
          {changes(net, go.option.route).map((c) => <p key={c.text} className="change">{c.text}.</p>)}
          {around.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} lead="Going around: " />)}
          {alerts.elevators.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} />)}
          <p className="more">
            {go.leaveIn > 0 && <>Includes {SPARE} spare minutes. </>}Arrive about {clockFull(go.option.reach)}.{go.later.length > 0 && <> Then {go.later.map((o) => clock(o.board)).join(", ")}.</>}
          </p>
        </>
      ) : (
        <><p className="waiting">{problem ?? (result?.kind === "none" ? result.reason : "Checking the next trains…")}</p>{trouble}</>
      )}
    </section>
  );
}
