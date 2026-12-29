import { Keyboard, View } from "react-native";
import type { Network } from "@/lib/network";
import { placeAt, type Spot } from "@/lib/start";
import { Button, Tap, T } from "./controls";
import { Icon } from "./bits";
import Closest from "./Closest";
import StationPicker from "./StationPicker";
import { s } from "./theme";

export default function FindPanel({ net, near, problem, auto, onNear, onPick, onStation, onGo, onClose }: {
  net: Network; near: { spot: Spot; address: string | null } | "looking" | null; problem: string; auto: boolean;
  onNear(): void; onPick(id: string): void; onStation(id: string): void; onGo: (() => void) | null; onClose(): void;
}) {
  const found = near === "looking" ? null : near;
  return <View style={s.panel}>
    <View style={s.row}><T accessibilityRole="header" style={[s.heading, s.grow]}>Find a station</T>
      <Tap label="Close" onPress={onClose} style={{ alignItems: "center" }}><Icon name="close" /></Tap></View>
    <Button disabled={near === "looking"} onPress={() => { Keyboard.dismiss(); onNear(); }} label={near === "looking" ? "Finding you…" : "Closest to me"}><Icon name="spot" /></Button>
    {!!problem && <T accessibilityRole="alert" style={s.problem}>{problem}</T>}
    <StationPicker key={String(auto)} net={net} label="Station, place or address" addresses value={found?.address ?? null} autoFocus={auto} onPick={onPick} />
    {found && <Closest net={net} spot={found.spot} from={found.address && placeAt(net, found.address).name} onPick={onStation} onGo={onGo} />}
  </View>;
}
