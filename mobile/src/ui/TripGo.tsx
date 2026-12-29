import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import { clock } from "@/lib/chicago";
import { blind, CAUSES, type Feed } from "@/lib/fresh";
import { along, ELSEWHERE, getsThere, hold, LOST, nextTurn, stopsLeft, type Held } from "@/lib/guide";
import { boardAt, boarding, leaveAt, steps, type Trip } from "@/lib/journey";
import { LINES, lineName } from "@/lib/lines";
import type { Network } from "@/lib/network";
import type { Spot } from "@/lib/start";
import type { Snapshot } from "@/lib/types";
import type { Walk } from "@/lib/walk";
import { Icon } from "./bits";
import { Button, Sign, T, Tap } from "./controls";
import { colors as c, s } from "./theme";
import { far, Turn } from "./WalkPanel";

type Times = (Feed & { old: boolean }) | null;
const inMinutes = (at: number, now: number) => (at - now < 45e3 ? "Your train is due" : `Your train is ${Math.max(1, Math.round((at - now) / 60e3))} min away`);

/** The one thing to do now, kept short so the view stays open: walk, wait, or ride. You say when you've got somewhere: underground, a phone can't tell. */
export default function TripGo({ net, now, trip, to, feed, arriving, foot, at, trains, eyes, onEyes, onTrip, onDone, onDetails, onStop }: {
  net: Network; now: number; trip: Trip; /** Where you're going, by name. */ to: string; /** Trains where you board. */ feed: Times; /** Trains where you get off, once aboard. */ arriving: Times;
  /** This step's walk. */ foot: Walk | null; at: Spot | null; trains: Snapshot | null; /** Through your own eyes, or null when this phone shows the flat map. */ eyes: boolean | null; onEyes(): void;
  onTrip(t: Trip): void; onDone(): void; onDetails(): void; onStop(): void;
}) {
  const all = steps(trip), step = all[trip.step], last = trip.step === all.length - 1, first = step.kind === "walk" && step.to !== null;
  const k = step.kind === "ride" ? step.leg : first ? 0 : trip.route.legs.length - 1, leg = trip.route.legs[k], line = leg.pattern.line, on = boardAt(net, leg), off = leaveAt(net, leg);
  const listed = feed?.data ? boarding(net, trip, k, feed.data.arrivals, now) : [], aboard = step.kind === "ride" ? trip.aboard ?? null : null;
  // Your train while you wait: the next one, or the one you tapped.
  const held = useRef<{ step: number; train: Held | null }>({ step: -1, train: null }), [, redraw] = useState(0);
  if (held.current.step !== trip.step) held.current = { step: trip.step, train: null };
  if (step.kind === "ride" && !aboard) held.current.train = hold(held.current.train, listed, now);
  const mine = held.current.train;
  const next = () => (last ? onDone() : onTrip({ ...trip, step: trip.step + 1, aboard: null }));

  let head = "", note = "", forward = "", go = next, turn: { by: number | null } | null = null, others: typeof listed = [], urgent = false, spoken = "";
  if (step.kind === "walk") {
    const place = first ? on.name : to, here = foot && at ? along(foot.line, at) : null, there = here && here.off < ELSEWHERE ? here : null;
    const left = there?.left ?? foot?.metres ?? null, near = there !== null && there.left < 50, move = foot && left !== null && !near ? nextTurn(foot, left) : null;
    forward = first ? `I've reached ${place}` : "I've arrived";
    if (there && there.off > LOST) head = "Head back to the blue line";
    else if (move) { head = move.metres > 25 ? `In ${far(move.metres)}, ${move.text[0].toLowerCase()}${move.text.slice(1)}` : move.text; turn = { by: move.turn }; }
    else head = near ? `${place} is right here` : `${foot ? "Keep going" : "Walk"} to ${place}`;
    const minutes = there ? Math.max(1, Math.ceil(there.left / 80)) : step.minutes, soon = first && minutes !== null ? listed.find((a) => a.at - minutes * 60e3 >= now) : undefined;
    note = [near || minutes === null ? "" : `${minutes} min${left === null ? "" : `, ${far(left)}`} left`, soon ? `${LINES[line].name} Line at ${clock(soon.at)}` : ""].filter(Boolean).join(". ");
    spoken = head;
  } else if (!aboard) {
    head = mine ? inMinutes(mine.at, now) : "Waiting for a train"; urgent = !!mine && mine.at - now < 45e3;
    const lost = feed ? blind(feed, !listed.length) : null;
    note = mine ? `${lineName(line)} toward ${leg.from <= leg.pattern.loop ? "the Loop" : leg.pattern.dest}, ${clock(mine.at)}` : lost ? `${CAUSES[lost].title}.` : !feed?.data ? "Checking the next trains…" : `CTA isn't listing a ${lineName(line)} train here right now. We'll keep checking.`;
    others = listed.filter((a) => `${a.line}-${a.run}` !== mine?.id).slice(0, 2);
    forward = "I'm on the train"; go = () => mine && onTrip({ ...trip, aboard: mine.id });
    spoken = mine ? `Your ${lineName(line)} train is ${urgent ? "due" : "on its way"}` : note;
  } else {
    const seen = trains?.trains.find((t) => `${t.line}-${t.run}` === aboard), left = seen ? stopsLeft(net, leg, seen.nextStation) : null, reach = arriving?.data ? getsThere(aboard, arriving.data.arrivals, now) : null;
    urgent = left === 1;
    head = left === 1 ? "Next stop is yours" : left ? `${left} stops to go` : `Get off at ${off.name}`;
    note = !seen ? `CTA isn't showing your train right now. Listen for ${off.name}.` : left === 0 ? `Your train may have passed ${off.name}.` : left === null ? `CTA shows this train hasn't reached ${on.name} yet${reach ? `. At ${off.name} about ${clock(reach)}` : ""}.` : `Get off at ${off.name}${reach ? `, about ${clock(reach)}` : ""}`;
    forward = last ? "I've arrived" : `I got off at ${off.name}`; spoken = head;
  }
  // Read aloud by VoiceOver when the step changes, not every minute.
  const said = useRef(spoken); useEffect(() => { if (said.current !== spoken) { said.current = spoken; AccessibilityInfo.announceForAccessibility(spoken); } }, [spoken]);
  return (
    <Sign line={urgent ? c.amber : step.kind === "ride" ? LINES[line].color : c.blue}>
      <View style={[s.row, { flexWrap: "nowrap" }]}>
        {turn && <Turn by={turn.by} color="#fff" size={34} />}
        <View style={{ flex: 1 }}>
          <T accessibilityRole="header" style={[s.heading, { fontSize: 26, lineHeight: 29 }]} numberOfLines={3} maxFontSizeMultiplier={1.4}>{head}</T>
          {!!note && <T>{note}</T>}
        </View>
        <Tap label="Stop and go back to the plan" onPress={onStop} style={{ alignItems: "center" }}><Icon name="close" /></Tap>
      </View>
      {others.map((a) => <Tap key={`${a.run}${a.at}`} label={`Take the ${clock(a.at)} instead`} onPress={() => { held.current.train = { id: `${a.line}-${a.run}`, at: a.at }; redraw((n) => n + 1); }} style={[s.row, { minHeight: 44, borderTopWidth: 1, borderColor: c.darkRule }]}>
        <T style={s.grow}>{lineName(a.line)} to {a.dest}</T><T style={s.bold}>{clock(a.at)}</T></Tap>)}
      <Button primary onPress={go} disabled={step.kind === "ride" && !aboard && !mine} label={forward} />
      <View style={[s.row, { justifyContent: "space-between" }]}>
        {eyes !== null && <Button plain onPress={onEyes} label={eyes ? "From above" : "First person"} />}
        {aboard ? <Button plain onPress={() => onTrip({ ...trip, aboard: null })} label="Wrong train" /> : trip.step > 0 ? <Button plain onPress={() => onTrip({ ...trip, step: trip.step - 1, aboard: null })} label="Back" /> : null}
        <Button plain onPress={onDetails} label="All steps" />
      </View>
    </Sign>
  );
}
