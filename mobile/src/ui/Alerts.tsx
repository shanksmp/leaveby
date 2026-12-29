import { View, Linking } from "react-native";
import { T, Button, Tap } from "./controls";
import { colors as c, Dark, s } from "./theme";
import { useContext } from "react";
import type { Alert, AlertList } from "@/lib/types";
import { Icon, LineDots } from "./bits";

/** One-line version for the commute sign and station boards. Opens the full list. */
export function AlertRow({ alert, lead, onOpen }: { alert: Alert; lead?: string; onOpen(): void }) {
  const dark = useContext(Dark), trouble = !lead && alert.kind === "trouble";
  const backgroundColor = trouble ? c.amber : dark ? c.darkSoft : c.soft;
  return <Tap label={`${lead ?? ""}${alert.title}. Details`} onPress={onOpen} style={[s.row, s.box, { backgroundColor }]}>
    <T style={[s.grow, s.semi, trouble && { color: c.ink }]}>{lead}{alert.title}</T>
    <T style={[s.link, trouble && { color: c.ink }]}>Details</T>
  </Tap>;
}

const PARTS = [["trouble", "May affect your ride"], ["notice", "Good to know"], ["elevator", "Elevators and escalators"]] as const;

export function AlertsPanel({ data, failed, live, onClose }: { data: AlertList | null; failed: boolean; live: boolean; onClose(): void }) {
  return (
    <View style={s.panel}>
      <View style={s.row}><T accessibilityRole="header" style={[s.heading, s.grow]}>CTA service alerts</T><Tap label="Close" onPress={onClose} style={{ alignItems: "center" }}><Icon name="close" /></Tap></View>
      {!live ? <T>Alerts are only shown with live trains.</T>
        : failed || !data ? <T>{failed ? "CTA's alerts can't be reached right now. Trying again shortly." : "Loading alerts…"}</T>
        : !data.alerts.length ? <T>No alerts for any &apos;L&apos; line right now.</T>
        : PARTS.map(([kind, title]) => {
          const some = data.alerts.filter((a) => a.kind === kind);
          return some.length > 0 && (
            <View key={kind} style={s.stack}>
              <T style={s.sub}>{title}</T>
              {some.map((a) => (
                <View style={[s.item, s.stack]} key={a.id}>
                  <View style={s.row}><T style={s.bold}>{a.title}</T><LineDots lines={a.lines} /></View>
                  {!!a.text && <T>{a.text}</T>}
                  <Button link plain label="Read more on CTA's site" onPress={() => Linking.openURL(`https://www.transitchicago.com/travel-information/alert-detail/?AlertId=${a.id}`)} />
                </View>
              ))}
            </View>
          );
        })}
    </View>
  );
}
