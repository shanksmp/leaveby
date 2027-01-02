import { useState } from "react";
import { View } from "react-native";
import { carName, detail, LENGTHS, readCar, shareable, type Car, type Report } from "@/lib/reports";
import { LINES } from "@/lib/lines";
import type { LineId } from "@/lib/types";
import { DANGERS } from "@/lib/safety";
import type { Riders } from "../reports";
import { Button, T, Tap } from "./controls";
import { colors as c, s } from "./theme";

/** A little train, front on the left. With `onPick`, each car can be tapped; without, it only shows which one. */
export function Cars({ of, at, color, dest, onPick }: { of: number; /** Counted from the front, or null for none. */ at: number | null; color: string; dest?: string; onPick?(n: number): void }) {
  const tall = onPick ? 52 : 18, pane = { flex: 1, maxWidth: onPick ? 9 : 5, height: onPick ? 13 : 5, borderRadius: 2, backgroundColor: "#dff1fa" };
  const car = (n: number) => {
    const on = at === n, nose = onPick ? 16 : 7, end = onPick ? 5 : 3;
    return <View style={{ height: tall, borderRadius: end, borderTopLeftRadius: n === 1 ? nose : end, borderTopRightRadius: n === of ? nose : end, overflow: "hidden", backgroundColor: on ? c.ink : "#c3cdd1", borderWidth: on && onPick ? 2 : 0, borderColor: c.ink }}>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: onPick ? 3 : 2, paddingHorizontal: 3, paddingTop: onPick ? 7 : 3 }}><View style={pane} /><View style={pane} /><View style={pane} /></View>
      {onPick && <T style={[s.bold, { textAlign: "center", lineHeight: 20, color: on ? "#fff" : c.ink }]} maxFontSizeMultiplier={1.1}>{n}</T>}
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: onPick ? 6 : 4, backgroundColor: color }} />
    </View>;
  };
  return <View style={{ gap: 4 }} accessible={!onPick} accessibilityLabel={onPick ? undefined : at ? carName(at, of) : undefined}>
    {onPick && <View style={[s.row, { justifyContent: "space-between", flexWrap: "nowrap" }]}><T fine style={s.semi}>← Front{dest ? `, toward ${dest === "Loop" ? "the Loop" : dest}` : ""}</T><T fine style={s.semi}>Back</T></View>}
    <View style={{ flexDirection: "row", gap: 3, maxWidth: onPick ? undefined : 30 * of }}>{Array.from({ length: of }, (_, i) => i + 1).map((n) => onPick
      ? <Tap key={n} label={carName(n, of)} selected={at === n} onPress={() => onPick(n)} style={{ flex: 1, minWidth: 0 }}>{car(n)}</Tap> : <View key={n} style={{ flex: 1 }}>{car(n)}</View>)}</View>
  </View>;
}

const urgent = (kind: string) => DANGERS.find((d) => d.id === kind)?.level === "now";

/** What riders say is happening on one train or at one station. Asks people who are there whether it still is. */
export function Reports({ list, where, there, now, riders, onSafety }: { list: Report[]; /** "On your train". */ where: string; /** We know you're there, so just ask. */ there: boolean; now: number; riders: Riders; onSafety(): void }) {
  const [busy, setBusy] = useState(""), [failed, setFailed] = useState("");
  const vote = (id: string, still: boolean) => { setBusy(id); setFailed(""); riders.vote(id, still).catch((e: Error) => setFailed(e.message)).finally(() => setBusy("")); };
  if (!list.length) return null;
  return <View style={[s.panel, { borderLeftWidth: 9, borderLeftColor: list.some((r) => urgent(r.kind)) ? c.star : c.amber }]}>
    {list.map((r) => <View key={r.id} style={s.stack}>
      <View accessible accessibilityLiveRegion="polite"><T fine>{where}</T><T style={s.sub}>{shareable(r.kind)}</T><T fine>{detail(r, now)}</T></View>
      {readCar(r.car) && <Cars of={readCar(r.car)!.of} at={readCar(r.car)!.n} color={LINES[r.place.split("-")[0] as LineId]?.color ?? c.slate} />}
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
export function Share({ kind, place, train, sure, riders }: { kind: string; place: string; train: { line: LineId; dest: string } | null; /** We know you're on it. */ sure: boolean; riders: Riders }) {
  const [at, setAt] = useState<number | null>(null), [of, setOf] = useState(train ? LINES[train.line].cars : 8), car: Car | null = at ? `${at}/${of}` : null, [state, setState] = useState<"ask" | "sending" | "sent">("ask"), [failed, setFailed] = useState("");
  if (state === "sent") return <View style={[s.box, { backgroundColor: c.soft }]}><T accessibilityLiveRegion="polite" style={s.bold}>Other riders can see it now.</T><T fine>It goes away after 15 minutes unless someone says it&apos;s still happening. This didn&apos;t alert 911 or CTA.</T></View>;
  const send = () => { setState("sending"); setFailed(""); riders.tell(kind, place, train ? car : null).then(() => setState("sent"), (e: Error) => { setFailed(e.message); setState("ask"); }); };
  return <View style={[s.box, s.stack, { borderWidth: 1, borderColor: c.rule }]}>
    <T style={s.sub}>Warn other riders</T>
    {train && <><T>Which car is it in? Tap it.</T>
      <Cars of={of} at={at} color={LINES[train.line].color} dest={train.dest} onPick={(n) => setAt(at === n ? null : n)} />
      <T style={s.semi} accessibilityLiveRegion="polite">{at ? carName(at, of) : "No car picked. That's fine if you're not sure."}</T>
      <View style={s.row}><T fine>Cars on your train:</T>{LENGTHS.map((n) => <Tap key={n} label={`${n} cars`} selected={of === n} onPress={() => { setOf(n); setAt((x) => (x && x > n ? null : x)); }} style={{ flex: 1, alignItems: "center", borderRadius: 10, backgroundColor: of === n ? c.sky : c.soft }}><T style={s.semi}>{n}</T></Tap>)}</View>
      <T fine>CTA doesn&apos;t tell us how long each train is, so change this if yours is different.</T></>}
    <Button primary disabled={state === "sending"} onPress={send} label={state === "sending" ? "Sending…" : sure ? `Tell riders on this ${train ? "train" : "platform"}` : `I'm ${train ? "on this train" : "at this station"}: tell riders`} />
    {!!failed && <T accessibilityLiveRegion="assertive" style={s.problem}>{failed}</T>}
    <T fine>Shares only what&apos;s happening and where. No name, and not your location. Please report only what you can see yourself.</T>
  </View>;
}
