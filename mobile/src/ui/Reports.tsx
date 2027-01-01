import { useState } from "react";
import { View } from "react-native";
import { CARS, detail, shareable, type Car, type Report } from "@/lib/reports";
import { DANGERS } from "@/lib/safety";
import type { Riders } from "../reports";
import { Button, T, Tap } from "./controls";
import { colors as c, s } from "./theme";

const urgent = (kind: string) => DANGERS.find((d) => d.id === kind)?.level === "now";

/** What riders say is happening on one train or at one station. Asks people who are there whether it still is. */
export function Reports({ list, where, there, now, riders, onSafety }: { list: Report[]; /** "On your train". */ where: string; /** We know you're there, so just ask. */ there: boolean; now: number; riders: Riders; onSafety(): void }) {
  const [busy, setBusy] = useState(""), [failed, setFailed] = useState("");
  const vote = (id: string, still: boolean) => { setBusy(id); setFailed(""); riders.vote(id, still).catch((e: Error) => setFailed(e.message)).finally(() => setBusy("")); };
  if (!list.length) return null;
  return <View style={[s.panel, { borderLeftWidth: 9, borderLeftColor: list.some((r) => urgent(r.kind)) ? c.star : c.amber }]}>
    {list.map((r) => <View key={r.id} style={s.stack}>
      <View accessible accessibilityLiveRegion="polite"><T fine>{where}</T><T style={s.sub}>{shareable(r.kind)}</T><T fine>{detail(r, now)}</T></View>
      {riders.said[r.id] === undefined || now - r.seen > 4 * 60e3 ? <><T>{there ? "Is it still happening?" : "If you're there: is it still happening?"}</T><View style={s.row}>
        <Button style={s.grow} disabled={busy === r.id} onPress={() => vote(r.id, true)} label="Yes, still" /><Button style={s.grow} disabled={busy === r.id} onPress={() => vote(r.id, false)} label="No, it's over" /></View></>
        : <View style={s.row}><T style={s.grow}>Thanks for telling other riders.</T>{riders.said[r.id] && <Button plain disabled={busy === r.id} onPress={() => vote(r.id, false)} label="It's over now" />}</View>}
    </View>)}
    {!!failed && <T accessibilityLiveRegion="assertive" style={s.problem}>{failed}</T>}
    <View style={s.row}><T fine style={s.grow}>From riders, not checked by anyone.</T><Button plain onPress={onSafety} label="Safety help" /></View>
  </View>;
}

/** Every report right now, above CTA's own alerts. */
export function AllReports({ list, now, name, onOpen }: { list: Report[]; now: number; name(place: string): string | null; onOpen(place: string): void }) {
  const known = list.filter((r) => name(r.place)); if (!known.length) return null;
  return <View style={s.panel}><T accessibilityRole="header" style={s.heading}>Rider reports</T><T fine>From riders, not checked by anyone.</T>
    {known.map((r) => <Tap key={r.id} label={`${shareable(r.kind)}, ${name(r.place)}. ${detail(r, now)} Show it`} onPress={() => onOpen(r.place)} style={s.item}><T style={s.bold}>{shareable(r.kind)}</T><T>{name(r.place)}</T><T fine>{detail(r, now)}</T></Tap>)}
  </View>;
}

/** Tells other riders. It never replaces a call for help, so it sits below that. */
export function Share({ kind, place, train, sure, riders }: { kind: string; place: string; train: boolean; /** We know you're on it. */ sure: boolean; riders: Riders }) {
  const [car, setCar] = useState<Car | null>(null), [state, setState] = useState<"ask" | "sending" | "sent">("ask"), [failed, setFailed] = useState("");
  if (state === "sent") return <View style={[s.box, { backgroundColor: c.soft }]}><T accessibilityLiveRegion="polite" style={s.bold}>Other riders can see it now.</T><T fine>It goes away after 15 minutes unless someone says it&apos;s still happening. This didn&apos;t alert 911 or CTA.</T></View>;
  const send = () => { setState("sending"); setFailed(""); riders.tell(kind, place, train ? car : null).then(() => setState("sent"), (e: Error) => { setFailed(e.message); setState("ask"); }); };
  return <View style={[s.box, s.stack, { borderWidth: 1, borderColor: c.rule }]}>
    <T style={s.sub}>Warn other riders</T>
    {train && <><T>Which part of the train?</T><View style={s.row}>{[...CARS, { id: null, title: "Not sure" }].map((x) => <Tap key={x.title} label={x.title} selected={car === x.id} onPress={() => setCar(x.id)} style={{ flexGrow: 1, alignItems: "center", paddingHorizontal: 8, borderRadius: 10, backgroundColor: car === x.id ? c.sky : c.soft }}><T style={s.semi}>{x.title}</T></Tap>)}</View></>}
    <Button primary disabled={state === "sending"} onPress={send} label={state === "sending" ? "Sending…" : sure ? `Tell riders on this ${train ? "train" : "platform"}` : `I'm ${train ? "on this train" : "at this station"}: tell riders`} />
    {!!failed && <T accessibilityLiveRegion="assertive" style={s.problem}>{failed}</T>}
    <T fine>Shares only what&apos;s happening and where. No name, and not your location. Please report only what you can see yourself.</T>
  </View>;
}
