"use client";
import { useMemo } from "react";
import { clock } from "@/lib/chicago";
import { blind, CAUSES, type Feed } from "@/lib/fresh";
import { boardAt, boarding, leaveAt, steps, type Trip } from "@/lib/journey";
import { LINES, lineName } from "@/lib/lines";
import type { Network } from "@/lib/network";
import { SPARE } from "@/lib/plan";
import { fullName } from "@/lib/start";
import type { Alert } from "@/lib/types";
import type { Walk } from "@/lib/walk";
import { AlertRow } from "./Alerts";
import { AskCta, Icon, NoTimes, OldTimes, Updated } from "./bits";
import TripMap from "./TripMap";
import { far } from "./WalkPanel";

/** A started trip, one step at a time. You say when you've got somewhere: underground, a phone can't tell. */
export default function TripSteps({ net, now, trip, to, feed, before, after, alerts, sooner, onStep, onStop, onDone, onRide, onWalk, onShow, onAlerts, onUpdate }: {
  net: Network; now: number; trip: Trip; /** Where you're going, by name. */ to: string; /** Trains at the station this step boards at. */ feed: (Feed & { old: boolean }) | null;
  /** The ways on foot, where we have them. */ before: Walk | null; after: Walk | null; alerts: Alert[]; /** Set when another plan now gets there clearly sooner. */ sooner: string | null;
  onStep(n: number): void; /** Back to the plan. */ onStop(): void; onDone(): void; onRide(id: string): void; onWalk(): void; onShow(): void; onAlerts(): void; onUpdate(): Promise<boolean>;
}) {
  const all = steps(trip), step = all[trip.step], { legs } = trip.route, last = trip.step === all.length - 1;
  const k = step.kind === "ride" ? step.leg : step.to ? 0 : legs.length - 1, leg = legs[k], line = leg.pattern.line, on = boardAt(net, leg), off = leaveAt(net, leg);
  const walks = useMemo(() => [before, after].flatMap((w) => (w ? [w.line] : [])), [before, after]);
  const first = step.kind === "walk" && step.to !== null, trains = feed?.data ? boarding(net, trip, k, feed.data.arrivals, now) : [];
  // Before setting off, only trains the walk leaves time for.
  const caught = first ? trains.filter((a) => a.at - (step.minutes ?? 0) * 60e3 >= now - 20e3) : trains, next = caught[0];
  const leaveIn = first && next ? Math.max(0, Math.floor((next.at - (step.minutes ?? 0) * 60e3 - SPARE * 60e3 - now) / 60e3)) : null;
  const lost = feed ? blind(feed, !caught.length) : null, count = leg.to - leg.from;
  const was = step.kind === "ride" && k ? leaveAt(net, legs[k - 1]) : null;
  const foot = step.kind === "walk" ? (first ? before : after) : null;
  const forward = last ? "I've arrived" : step.kind === "walk" ? `I'm at ${on.name}` : `I'm at ${off.name}`;
  return (
    <section className="sign steps" aria-label="Your trip, step by step" style={{ "--line": step.kind === "ride" ? LINES[line].color : "#4a5d67" } as React.CSSProperties}>
      <header>
        <p><b>To {to}</b><span>Step {trip.step + 1} of {all.length}</span></p>
        <button className="round" onClick={onStop} aria-label="Stop and go back to the plan" title="Back to the plan"><Icon name="close" /></button>
      </header>
      <ol className="track" aria-hidden="true">{all.map((s, i) => <li key={i} className={i === trip.step ? "on" : i < trip.step ? "done" : ""} style={{ background: s.kind === "ride" ? LINES[legs[s.leg].pattern.line].color : undefined }}>{s.kind === "walk" && <Icon name="walk" />}</li>)}</ol>
      <div aria-live="polite">
        {step.kind === "walk"
          ? <><h2>Walk to {first ? fullName(on) : to}</h2><p className="change">{step.minutes === null ? "" : `${step.minutes} min`}{foot ? `, ${far(foot.metres)}` : ""}{leaveIn !== null && <>. <b>{leaveIn > 0 ? `Leave in ${leaveIn} min` : "Leave now"}</b></>}</p></>
          : <><h2>{was ? "Change to" : "Take"} the {lineName(line)}</h2>
            {was && was.id !== on.id && <p className="change">Walk from {was.name} to {on.name}.</p>}
            <p className="change">Board at <b>{on.name}</b>, toward {leg.from <= leg.pattern.loop ? "the Loop" : leg.pattern.dest}.</p>
            <p className="change">Get off at <b>{off.name}</b>, {count === 1 ? "the next stop" : `${count} stops`}, about {Math.max(1, Math.round(leg.ride / 60))} min.</p></>}
      </div>
      {alerts.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} />)}
      {feed && (caught.length > 0 ? (
        <>
          <p className="more">{first ? "Trains you can make" : `Next trains at ${on.name}`}</p>
          {feed.old && feed.asOf !== null && <OldTimes why={feed.failed ?? "waiting"} asOf={feed.asOf} onUpdate={onUpdate} />}
          <ul>{caught.slice(0, 3).map((a) => <li key={`${a.run}${a.at}`}><button className="train" onClick={() => onRide(`${a.line}-${a.run}`)} title="Show this train on the map"><span><b>{lineName(a.line)}</b> to {a.dest}{(a.scheduled || a.delayed) && <small>{a.scheduled ? "Scheduled, not tracked yet" : "Running late"}</small>}</span><time>{clock(a.at)}</time></button></li>)}</ul>
        </>
      ) : lost ? <><p className="change"><b>{CAUSES[lost].title}.</b></p><NoTimes why={lost} asOf={feed.asOf} now={now} holidays={net.holidays} /></>
        : !feed.data || feed.old ? <p className="more">Checking the next trains…</p>
        : <><p className="change">{first && trains.length ? "You can't get there in time for any train CTA lists so far." : `CTA isn't listing a ${lineName(line)} train for this trip at ${on.name} right now.`}{first ? " Don't head out yet." : ""} We&apos;ll keep checking.</p><AskCta now={now} holidays={net.holidays} /></>)}
      {sooner && <p className="other"><span>{sooner}</span> <button className="link" onClick={onStop}>See it</button></p>}
      <div className="go-on">
        {trip.step > 0 && <button className="second" onClick={() => onStep(trip.step - 1)}>Back</button>}
        <button className="primary" onClick={() => (last ? onDone() : onStep(trip.step + 1))}>{forward}</button>
      </div>
      {foot && <button className="link turns" onClick={onWalk}>Walking directions</button>}
      <button className="link turns on-phone" onClick={onShow}>See the whole trip on the map</button>
      <TripMap net={net} route={trip.route} walks={walks} leg={step.kind === "ride" ? k : null} onShow={onShow} />
      {feed?.data && !feed.old && feed.asOf !== null && <Updated asOf={feed.asOf} now={now} onUpdate={onUpdate} />}
    </section>
  );
}
