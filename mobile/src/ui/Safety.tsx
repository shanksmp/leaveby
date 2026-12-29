import { useState } from "react";
import { Linking, View } from "react-native";
import { CTA_HOURS, CTA_PHONE } from "@/lib/contact";
import { CAR_NUMBER, DANGERS } from "@/lib/safety";
import { Icon } from "./bits";
import { Button, T, Tap } from "./controls";
import { colors as c, s } from "./theme";

/** Help when something is wrong: 911 first, then what to do. The phone asks before it calls. Nothing is sent from here. */
export default function Safety({ where, onClose }: { /** What to tell 911 about where you are, as far as the app knows. */ where: { say: string; train: boolean } | null; onClose(): void }) {
  const [id, setId] = useState<string | null>(null), [failed, setFailed] = useState(""), d = DANGERS.find((x) => x.id === id);
  const call = (number: string) => { setFailed(""); Linking.openURL(`tel:${number}`).catch(() => setFailed(`This device can't make calls. Dial ${number} on a phone.`)); };
  const emergency = <Tap label="Call 911" onPress={() => call("911")} style={{ minHeight: 60, borderRadius: 10, backgroundColor: c.star, alignItems: "center" }}><T style={[s.heading, { color: "#fff" }]}>Call 911</T></Tap>;
  return (
    <View style={[s.panel, { borderTopWidth: 9, borderTopColor: c.star }]}>
      <View style={[s.row, { flexWrap: "nowrap" }]}>
        <T accessibilityRole="header" style={[s.heading, { flex: 1 }]}>{d ? d.title : "Are you in danger?"}</T>
        <Tap label="Close" onPress={onClose} style={{ alignItems: "center" }}><Icon name="close" /></Tap>
      </View>
      {d?.level !== "later" && emergency}
      {!!failed && <T accessibilityLiveRegion="assertive" style={s.problem}>{failed}</T>}
      {d?.level !== "later" && where && <View style={[s.box, { backgroundColor: c.soft, gap: 4 }]}>
        <T fine>Tell them where you are</T><T style={s.bold}>{where.say}</T>{where.train && <T fine>{CAR_NUMBER}</T>}
      </View>}
      {d ? <>
        <View style={s.stack}>{d.steps.map((x, i) => <View key={i} style={[s.row, { flexWrap: "nowrap", alignItems: "flex-start" }]}><T style={s.bold}>{i + 1}.</T><T style={{ flex: 1 }}>{x}</T></View>)}</View>
        {(d.level === "later" || d.id === "harassment") && <><Button onPress={() => call(CTA_PHONE)} label={`Call CTA, ${CTA_PHONE}`} /><T fine>Answered {CTA_HOURS}. Not for emergencies.</T></>}
        {d.id === "theft" && <Button onPress={() => call("311")} label="Call 311" />}
        <Button plain onPress={() => { setId(null); setFailed(""); }} label="Something else is happening" />
      </> : <>
        <T style={s.sub}>What&apos;s happening?</T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {DANGERS.map((x) => <Tap key={x.id} label={x.title} onPress={() => setId(x.id)} style={{ flexGrow: 1, flexBasis: "46%", padding: 12, borderRadius: 10, backgroundColor: x.level === "now" ? "#fbe3e5" : x.level === "ask" ? "#ffefc4" : c.soft }}><T style={s.semi}>{x.title}</T></Tap>)}
        </View>
      </>}
      <T fine>This app can&apos;t detect danger, and it doesn&apos;t alert 911, CTA or other riders. You have to call.</T>
    </View>
  );
}
