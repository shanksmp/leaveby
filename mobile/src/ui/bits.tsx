import { useContext, useEffect, useRef, useState } from "react";
import { LINES, lineName } from "@/lib/lines";
import type { LineId } from "@/lib/types";
import { clockFull } from "@/lib/chicago";
import { ago, CAUSES, type Cause } from "@/lib/fresh";
import { answersNow, CTA_HOURS, CTA_PHONE } from "@/lib/contact";
import { Linking, View, Text } from "react-native";
import Svg, { Path } from "react-native-svg";
import { colors as c, Dark, s } from "./theme";
import { Button, T } from "./controls";

export function LineTag({ line, short }: { line: LineId; short?: boolean }) {
  const l = LINES[line];
  return <T style={[s.bold, { backgroundColor: l.color, color: l.ink, borderRadius: 5, padding: 4 }]}>{short ? l.name : lineName(line)}</T>;
}
export function LineDots({ lines }: { lines: LineId[] }) {
  return <View accessible accessibilityRole="image" accessibilityLabel={lines.map(l => LINES[l].name).join(", ")} style={[s.row, { gap: 3 }]}>
    {lines.map(l => <View key={l} style={{ backgroundColor: LINES[l].color, width: 11, height: 11, borderRadius: 6 }} />)}
  </View>;
}
const PATHS = {
  safety: "M10 2.500l6 2.200v4.600c0 3.800-2.500 6.700-6 8.200-3.500-1.500-6-4.400-6-8.200V4.700zM10 6.500v4M10 13.200v.1",
  close: "M5 5l10 10M15 5L5 15", swap: "M6 4v11M6 4L3 7M6 4l3 3M14 16V5M14 16l-3-3M14 16l3-3", plus: "M10 4v12M4 10h12", minus: "M4 10h12",
  walk: "M11 4.500a1.300 1.300 0 1 0 0-2.600 1.300 1.300 0 0 0 0 2.600zM10.500 7L9 11.500l3 2.500 1 4M9 11.500L8 15l-2.500 3M10.500 7L7 8.500 6 11.500M10.500 7l1.500 2.500 3 1",
  spot: "M10 2v3M10 15v3M2 10h3M15 10h3M10 15a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  search: "M9 14.500a5.500 5.500 0 1 0 0-11 5.500 5.500 0 0 0 0 11zM13 13l4 4", home: "M3.500 9.500L10 4l6.500 5.500M5.500 8.500V16h9V8.500", edit: "M4 16l1-4 8.500-8.500 3 3L8 15z",
};
export function Icon({ name }: { name: keyof typeof PATHS }) {
  return <Svg viewBox="0 0 20 20" width={20} height={20} accessible={false} fill="none"
    stroke={useContext(Dark) ? "#fff" : c.ink} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><Path d={PATHS[name]} /></Svg>;
}
export function OldTimes({ why, asOf, onUpdate }: { why: Cause | "waiting"; asOf: number; onUpdate?: () => Promise<boolean> }) {
  if (why === "waiting") return <T fine>Getting the latest times…</T>;
  return <View style={[s.box, { backgroundColor: "#ffe9a8" }]}>
    <T accessibilityLiveRegion="polite" style={{ color: "#3b2c00" }}><Text style={s.bold}>{CAUSES[why].title}.</Text> These times are from {clockFull(asOf)} and may have changed.</T>
    {onUpdate && <Update asOf={asOf} onUpdate={onUpdate} />}
  </View>;
}
export function Updated({ asOf, now, onUpdate }: { asOf: number; now: number; onUpdate: () => Promise<boolean> }) {
  return <View style={s.row}><T fine>Updates by itself. Last update {ago(asOf, now)}.</T><Update asOf={asOf} onUpdate={onUpdate} /></View>;
}
function Update({ asOf, onUpdate }: { asOf: number; onUpdate: () => Promise<boolean> }) {
  const [state, set] = useState<"" | "busy" | "same" | "new" | "failed">(""), latest = useRef(asOf), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { latest.current = asOf; }, [asOf]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const press = async () => {
    const was = latest.current; set("busy");
    const [ok] = await Promise.all([onUpdate().catch(() => false), new Promise((r) => setTimeout(r, 500))]);
    set(!ok ? "failed" : latest.current - was > 1500 ? "new" : "same");
    timer.current = setTimeout(() => set(""), 4000); // and a rest before the next one
  };
  const label = { "": "Update", busy: "Updating…", same: "Already the latest", new: "Updated", failed: "Couldn't update" }[state];
  return <Button accessibilityLiveRegion="polite" disabled={state !== ""} onPress={press} label={label} />;
}
export function NoTimes({ why, asOf, now, holidays }: { why: Cause; asOf: number | null; now: number; holidays: Record<string, number> }) {
  return (
    <>
      <T>{CAUSES[why].detail} This doesn&apos;t mean there are no trains.</T>
      <T fine>{asOf !== null && <>Last updated at {clockFull(asOf)}. </>}We&apos;ll keep trying.</T>
      <AskCta now={now} holidays={holidays} />
    </>
  );
}

/** Where to ask when we can't tell. Only offers a call when somebody is there to answer. */
export function AskCta({ now, holidays }: { now: number; holidays: Record<string, number> }) {
  return answersNow(now, holidays)
    ? <><Button link label="Call CTA to check" onPress={() => Linking.openURL(`tel:+${CTA_PHONE.replace(/-/g, "")}`)} />
      <T fine>{CTA_PHONE}. A person answers {CTA_HOURS}.</T></>
    : <T fine>CTA&apos;s phone line ({CTA_PHONE}) is likely closed now. A person answers {CTA_HOURS}.</T>;
}
