import { createContext } from "react";
import { StyleSheet } from "react-native";

export const colors = {
  ink: "#13222a", muted: "#4b5e67", paper: "#fbfcfb", rule: "#d5dddd", sky: "#b3ddf2",
  star: "#c8102e", amber: "#ffc53d", darkRule: "#38505c", dim: "#b9c8ce", slate: "#4a5d67",
  soft: "#e7eded", darkSoft: "#2a414d", blue: "#0b6fa4",
};
export const fonts = {
  text: "InstrumentSans_400Regular", semi: "InstrumentSans_600SemiBold", bold: "InstrumentSans_700Bold",
  display: "BigShoulders_700Bold", heavy: "BigShoulders_800ExtraBold",
};
export const gap = 16;
export const Dark = createContext(false);
export const s = StyleSheet.create({
  panel: { width: "100%", padding: gap, gap: 10, borderRadius: 14, backgroundColor: colors.paper },
  sign: { backgroundColor: colors.ink, borderTopWidth: 9, paddingTop: 12 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  stack: { gap: 8 },
  item: { borderTopWidth: 1, borderColor: colors.rule, paddingVertical: 9 },
  box: { padding: 10, borderRadius: 10 },
  text: { fontFamily: fonts.text, fontSize: 15, flexShrink: 1, color: colors.ink },
  bold: { fontFamily: fonts.bold },
  semi: { fontFamily: fonts.semi },
  heading: { fontFamily: fonts.display, fontSize: 30 },
  sub: { fontFamily: fonts.bold, fontSize: 18 },
  fine: { fontSize: 13, color: colors.muted },
  problem: { color: "#a50d25", fontFamily: fonts.semi },
  link: { textDecorationLine: "underline", fontFamily: fonts.semi },
  warn: { backgroundColor: colors.amber, color: colors.ink, padding: 10, borderRadius: 8 },
});
