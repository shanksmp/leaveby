import { View, Text } from "react-native";
import { T, Button, Tap, Sign, Train } from "./controls";
import { colors as c, s } from "./theme";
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
export default function TripSteps({ net, now, trip, to, feed, before, after, alerts, sooner, onStep, onStop, onDone, onRide, onWalk, onShow, onAlerts, onUpdate, onShort }: {
  net: Network; now: number; trip: Trip; /** Where you're going, by name. */ to: string; /** Trains at the station this step boards at. */ feed: (Feed & { old: boolean }) | null;
  /** The ways on foot, where we have them. */ before: Walk | null; after: Walk | null; alerts: Alert[]; /** Set when another plan now gets there clearly sooner. */ sooner: string | null;
  onStep(n: number): void; /** Back to the plan. */ onStop(): void; onDone(): void; onRide(id: string): void; onWalk(): void; onShow(): void; onAlerts(): void; onUpdate(): Promise<boolean>; /** Back to the short panel with the view. */ onShort(): void;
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
    <Sign line={step.kind === "ride" ? LINES[line].color : c.slate}>
      <View style={s.row}>
        <View style={s.grow}><T style={s.bold}>To {to}</T><T fine>Step {trip.step + 1} of {all.length}</T></View>
        <Tap label="Stop and go back to the plan" onPress={onStop} style={{ alignItems: "center" }}><Icon name="close" /></Tap>
      </View>
      <View style={s.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {all.map((part, i) => <View key={i} style={{ flex: 1, minHeight: 24, alignItems: "center", borderRadius: 5,
          backgroundColor: part.kind === "ride" ? LINES[legs[part.leg].pattern.line].color : "#5b727d",
          borderWidth: i === trip.step ? 2 : 0, borderColor: "#fff", opacity: i === trip.step ? 1 : i < trip.step ? 0.7 : 0.4 }}>
          {part.kind === "walk" && <Icon name="walk" />}
        </View>)}
      </View>
      <View accessibilityLiveRegion="polite" style={s.stack}>
        {step.kind === "walk"
          ? <><T accessibilityRole="header" style={s.heading}>Walk to {first ? fullName(on) : to}</T><T>{step.minutes === null ? "" : `${step.minutes} min`}{foot ? `, ${far(foot.metres)}` : ""}{leaveIn !== null && <>. <Text style={s.bold}>{leaveIn > 0 ? `Leave in ${leaveIn} min` : "Leave now"}</Text></>}</T></>
          : <><T accessibilityRole="header" style={s.heading}>{was ? "Change to" : "Take"} the {lineName(line)}</T>
            {was && was.id !== on.id && <T>Walk from {was.name} to {on.name}.</T>}
            <T>Board at <Text style={s.bold}>{on.name}</Text>, toward {leg.from <= leg.pattern.loop ? "the Loop" : leg.pattern.dest}.</T>
            <T>Get off at <Text style={s.bold}>{off.name}</Text>, {count === 1 ? "the next stop" : `${count} stops`}, about {Math.max(1, Math.round(leg.ride / 60))} min.</T></>}
      </View>
      {alerts.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} />)}
      {feed && (caught.length > 0 ? (
        <>
          <T fine>{first ? "Trains you can make" : `Next trains at ${on.name}`}</T>
          {feed.old && feed.asOf !== null && <OldTimes why={feed.failed ?? "waiting"} asOf={feed.asOf} onUpdate={onUpdate} />}
          {caught.slice(0, 3).map(a => <Train key={`${a.run}${a.at}`} a={a} detail onRide={onRide} />)}
        </>
      ) : lost ? <><T><Text style={s.bold}>{CAUSES[lost].title}.</Text></T><NoTimes why={lost} asOf={feed.asOf} now={now} holidays={net.holidays} /></>
        : !feed.data || feed.old ? <T fine>Checking the next trains…</T>
        : <><T>{first && trains.length ? "You can't get there in time for any train CTA lists so far." : `CTA isn't listing a ${lineName(line)} train for this trip at ${on.name} right now.`}{first ? " Don't head out yet." : ""} We&apos;ll keep checking.</T><AskCta now={now} holidays={net.holidays} /></>)}
      {sooner && <View style={[s.row, s.box, { backgroundColor: c.darkSoft }]}><T style={s.grow}>{sooner}</T><Button plain onPress={onStop} label="See it" /></View>}
      <View style={s.row}>
        {trip.step > 0 && <Button onPress={() => onStep(trip.step - 1)} label="Back" />}
        <Button primary style={s.grow} onPress={() => last ? onDone() : onStep(trip.step + 1)} label={forward} />
      </View>
      <Button plain onPress={onShort} label="Show just this step" />
      {foot && <Button plain onPress={onWalk} label="Walking directions" />}
      <Button plain onPress={onShow} label="See the whole trip on the map" />
      <TripMap net={net} route={trip.route} walks={walks} leg={step.kind === "ride" ? k : null} onShow={onShow} />
      {feed?.data && !feed.old && feed.asOf !== null && <Updated asOf={feed.asOf} now={now} onUpdate={onUpdate} />}
    </Sign>
  );
}
