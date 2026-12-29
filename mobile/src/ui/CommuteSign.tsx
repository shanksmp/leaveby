import { View, Text, useWindowDimensions } from "react-native";
import { T, Button, Tap, Sign, Train } from "./controls";
import { colors as c, fonts, s } from "./theme";
import { clock, clockFull } from "@/lib/chicago";
import { LINES, lineName } from "@/lib/lines";
import type { Alert } from "@/lib/types";
import type { Network } from "@/lib/network";
import { changes, SPARE, type Answer, type Route } from "@/lib/plan";
import { doorAt, placeAt, type Plan } from "@/lib/start";
import type { Places } from "@/lib/trip";
import type { Relevant } from "@/lib/alerts";
import { AlertRow } from "./Alerts";
import { CAUSES, type Cause } from "@/lib/fresh";
import { leaveAt } from "@/lib/journey";
import TripMap from "./TripMap";
import { AskCta, Icon, NoTimes, OldTimes, Updated } from "./bits";

export default function CommuteSign({ net, now, from, to, walk, places, result, asOf, old, lost, problem, alerts, around, checked, route, walks, onStart, onShow, onUpdate, onFlip, onEdit, onEnd, onSave, onRide, onAlerts, onWalk, off, other, onSwitch }: {
  net: Network; now: number; /** The start station, once we know it. */ from: string | null; to: string; /** Minutes on foot, or null when starting at the station. */ walk: number | null; places: Places; result: Answer | null; /** When these times were good, and what went wrong if that is too long ago to stay quiet about. */ asOf: number | null; old: Cause | "waiting" | null; /** Why we have no times at all. */ lost: Cause | null; problem: string | null;
  /** CTA alerts that touch this trip, and whether we managed to ask. */
  alerts: Relevant; /** Trouble this answer steers around. */ around: Alert[]; checked: "yes" | "waiting" | "failed";
  /** The train or trains to take, for the small map, and the ways on foot. */ route: Route | null; walks: [number, number][][]; onStart(): void; onShow(): void; onUpdate(): Promise<boolean>;
  onFlip(): void; onEdit(): void; onEnd(): void; onSave(as: "home" | "work"): void; onRide(run: string): void; onAlerts(): void; /** Null when there is no way to show. */ onWalk: (() => void) | null; /** For an address: where to get off, the walk from there, and when you'd be at the door. */ off: { station: string; walk: number | null; door: number } | null;
  /** A clearly better way from another station. Offered, never forced: you may be walking already. */ other: { plan: Plan; why: "faster" | "trouble" } | null; onSwitch(): void;
}) {
  const { fontScale } = useWindowDimensions(), name = (id: string) => placeAt(net, id).name;
  const go = result?.kind === "go" ? result : null, a = go?.option.arrival;
  const next = [...new Set(go?.later.map((o) => clock(o.board)))].filter((t) => !a || t !== clock(a.at));
  const calm = go?.level === "ok";
  // "Running normally" is a promise, so it needs both the trains and CTA's alerts to agree.
  // A timetable time is a plan, not a sighting.
  const planned = calm && a?.scheduled;
  const status = !calm ? go?.status : planned ? "This is the scheduled time. The train hasn't shown up on CTA's tracker yet, so it may change." : checked === "yes" ? "Running normally." : checked === "failed" ? "Trains look on time, but CTA's alerts can't be checked right now." : "Trains look on time.";
  const trouble = alerts.trouble.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} />);
  return (
    <Sign line={a ? LINES[a.line].color : c.slate}>
      <View style={s.row}>
        <View style={s.grow}><T style={s.bold}>To {name(to)}{to === places.home ? " (home)" : to === places.work ? " (work)" : ""}</T>
          {from && <T fine>{walk === null ? `Starting at ${name(from)}` : `${onWalk ? "" : "About "}${walk} min walk to ${name(from)}`}</T>}</View>
        {from && <Tap label="Show the way back" onPress={onFlip} style={{ alignItems: "center" }}><Icon name="swap" /></Tap>}
        {onWalk && <Tap label="Walking directions" onPress={onWalk} style={{ alignItems: "center" }}><Icon name="walk" /></Tap>}
        <Tap label="Change trip" onPress={onEdit} style={{ alignItems: "center" }}><Icon name="edit" /></Tap>
        <Tap label="End trip" onPress={onEnd} style={{ alignItems: "center" }}><Icon name="close" /></Tap>
      </View>
      {go && a ? (
        <>
          <T style={[s.heading, { fontSize: 34 }]}>
            {go.leaveIn > 0 ? <>{walk === null ? "Train in" : "Leave in"} <Text maxFontSizeMultiplier={1.35} style={{ fontFamily: fonts.heavy, fontSize: 96, lineHeight: 92 }}>{go.leaveIn}</Text> min</> : <Text style={{ fontFamily: fonts.heavy, fontSize: 68 }}>{walk === null ? "Train due" : "Leave now"}</Text>}
          </T>
          <Train a={a} onRide={onRide} />
          <Button primary onPress={onStart} label="Start" />
          {trouble}
          {old && asOf !== null && <OldTimes why={old} asOf={asOf} onUpdate={onUpdate} />}
          {(!calm || planned || !trouble.length) && !(old && calm && !planned) && <T style={[s.semi, !planned && (calm ? { color: "#8fe0ae" } : s.warn)]}>{status}</T>}
          {route && <View style={[s.row, { flexWrap: fontScale > 1.3 ? "wrap" : "nowrap", gap: 12 }]}>
            <TripMap net={net} route={route} walks={walks} leg={null} onShow={onShow} />
            <View style={[s.stack, s.grow]}>
              <T>1. Board at {from && name(from)}, <Text style={s.bold}>{clock(a.at)}</Text>.</T>
              {changes(net, go.option.route, go.option.links).map((c, i) => <T key={c.text}>{i + 2}. {c.text}{c.link ? <>, <Text style={s.bold}>{clock(c.link.at)}</Text>{c.link.scheduled && " (scheduled)"}</> : null}.</T>)}
              <T>{route.legs.length + 1}. Get off at {off ? <>{name(off.station)}, then walk {off.walk} min</> : leaveAt(net, route.legs[route.legs.length - 1]).name}.</T>
            </View>
          </View>}
          {around.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} lead="Going around: " />)}
          {alerts.elevators.map((x) => <AlertRow key={x.id} alert={x} onOpen={onAlerts} />)}
          <T fine>
            {off ? <>You&apos;d be at {name(to)} about {clockFull(off.door)}.</> : <>You&apos;d arrive at {name(to)} about {clockFull(go.option.reach)}.</>}{walk !== null && go.leaveIn > 0 && <> &quot;Leave in&quot; allows for the walk and {SPARE} spare minutes.</>}
          </T>
          {next.length > 0 && <T fine>If you miss it, the next {next.length > 1 ? "trains leave" : "train leaves"} at {next.join(", ")}.</T>}
          {!old && asOf !== null && <Updated asOf={asOf} now={now} onUpdate={onUpdate} />}
        </>
      ) : (
        lost && !problem ? (
          <>
            <T style={s.heading}>{CAUSES[lost].title}</T>
            <NoTimes why={lost} asOf={asOf} now={now} holidays={net.holidays} />
            {trouble}
          </>
        ) : result?.kind === "none" && result.unsure && !problem ? (
          <>
            <T style={s.heading}>Can&apos;t confirm a train yet</T>
            <T>{result.reason}</T>
            {result.unsure.arriving.length > 0 && from && <T fine>{lineName(result.unsure.line)} trains due to arrive at {name(from)}: {result.unsure.arriving.map((t) => clock(t)).join(", ")}. CTA doesn&apos;t say when they leave again.</T>}
            {trouble}
            <AskCta now={now} holidays={net.holidays} />
          </>
        ) : <><T style={s.sub}>{problem ?? (result?.kind === "none" ? result.reason : "Checking the next trains…")}</T>{trouble}</>
      )}
      {other?.plan.result?.kind === "go" && (
        <View style={[s.row, s.box, { backgroundColor: c.darkSoft }]}><T style={s.grow}><Text style={s.bold}>{other.why === "faster" ? "Faster now" : "Avoids the trouble"}:</Text> {lineName(other.plan.result.option.arrival.line)} from {name(other.plan.start.station)}, {other.plan.start.walk} min walk. {off ? "At the door" : "Arrive"} about {clockFull(doorAt(other.plan))}.</T><Button plain onPress={onSwitch} label="Switch" /></View>
      )}
      {to !== places.home && to !== places.work && (
        <View style={s.row}><T fine>Go here often? Save as</T>
          <Button plain label="Home" onPress={() => onSave("home")} /><T fine>or</T>
          <Button plain label="Work" onPress={() => onSave("work")} /></View>
      )}
    </Sign>
  );
}
