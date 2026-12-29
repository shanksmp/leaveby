import { clock } from "@/lib/chicago";
import { lineName } from "@/lib/lines";
import type { Arrival } from "@/lib/types";
import { createContext, useContext, type ReactNode } from "react";
import { Pressable, Text, View, type TextProps, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import { colors as c, Dark, s } from "./theme";

export function Sign({ line = c.star, children }: { line?: string; children: ReactNode }) {
  return <Dark.Provider value><View style={[s.panel, s.sign, { borderTopColor: line }]}>{children}</View></Dark.Provider>;
}
export function T({ style, fine, ...props }: TextProps & { fine?: boolean }) {
  const dark = useContext(Dark);
  return <Text {...props} style={[s.text, fine && s.fine, dark && { color: fine ? c.dim : "#fff" }, style]} />;
}
type Action = {
  accessibilityLiveRegion?: PressableProps["accessibilityLiveRegion"];
  label: string; onPress(): void; disabled?: boolean; selected?: boolean; link?: boolean;
  style?: StyleProp<ViewStyle>; children?: ReactNode; onPressIn?: PressableProps["onPressIn"];
  onPressOut?: PressableProps["onPressOut"];
};
export function Tap({ label, selected, link, disabled = false, style, ...props }: Action) {
  return <Pressable {...props} disabled={disabled} accessibilityRole={link ? "link" : "button"}
    accessibilityLabel={label} accessibilityState={{ disabled, selected }}
    style={({ pressed }) => [{ minWidth: 44, minHeight: 44, justifyContent: "center", maxWidth: "100%" },
      style, (pressed || disabled) && { opacity: 0.6 }]} />;
}
export function Button({ primary, plain, children, style, ...props }: Action & { primary?: boolean; plain?: boolean }) {
  const dark = useContext(Dark);
  const backgroundColor = plain ? "transparent" : primary ? (dark ? "#fff" : c.ink) : dark ? c.darkSoft : c.soft;
  return <Tap {...props} style={[s.row, s.box, { backgroundColor, justifyContent: "center" }, style]}>
    {children}<T style={[s.semi, plain && s.link, primary && { color: dark ? c.ink : "#fff" }]}>{props.label}</T>
  </Tap>;
}

// A handled tap on Submit needn't blur the focused field first.
export const Pending = createContext<{ current: (() => { label: string; id: string | null }) | null } | null>(null);

export function Train({ a, onRide, detail }: { a: Arrival; onRide(id: string): void; detail?: boolean }) {
  const line = lineName(a.line), time = clock(a.at);
  const note = detail && (a.scheduled ? "Scheduled, not tracked yet" : a.delayed ? "Running late" : "");
  return <Tap label={`${line} to ${a.dest}, ${time}. ${note || ""} Show this train on the map`}
    onPress={() => onRide(`${a.line}-${a.run}`)} style={[s.row, s.item, { borderColor: c.darkRule }]}>
    <View style={s.grow}><T><Text style={s.bold}>{line}</Text> to {a.dest}</T>{!!note && <T fine>{note}</T>}</View>
    <T style={s.heading}>{time}</T>
  </Tap>;
}
