import { View, Text } from "react-native";
import { Button, Tap, T } from "./controls";
import { Icon } from "./bits";
import { s } from "./theme";

export default function About({ live, onAlerts, onClose }: { live: boolean; onAlerts(): void; onClose(): void }) {
  return <View style={s.panel}>
    <View style={s.row}><T accessibilityRole="header" style={[s.heading, s.grow]}>{live ? "Live trains" : "Sample trains"}</T>
      <Tap label="Close" onPress={onClose} style={{ alignItems: "center" }}><Icon name="close" /></Tap></View>
    {live
      ? <T>Positions and times come from CTA Train Tracker about every 20 seconds. Trains are located by track sensors, not GPS, so expect them to be a block or two out.</T>
      : <T>These trains follow CTA&apos;s printed timetable, with a few late and missing ones made up to show the warnings. <Text style={s.bold}>Don&apos;t plan a real trip with them.</Text></T>}
    {live && <Button plain onPress={onAlerts} label="See CTA service alerts" />}
    <T fine>Data provided by Chicago Transit Authority. Independent project, not affiliated with or endorsed by CTA.</T>
  </View>;
}
