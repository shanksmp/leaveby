import { useContext, useRef, useState } from "react";
import { View, Keyboard } from "react-native";
import { colors as c, Dark, s } from "./theme";
import { Button, Pending, T, Tap } from "./controls";
import type { Network } from "@/lib/network";
import type { Going, Places } from "@/lib/trip";
import { placeAt } from "@/lib/start";
import { Icon } from "./bits";
import StationPicker from "./StationPicker";

/** Home and Work as one-tap destinations. Shows only what has been saved. */
export function Shortcuts({ net, places, except, onPick }: { net: Network; places: Places; except?: string | null; onPick(id: string): void }) {
  const list = (["home", "work"] as const).filter((k) => places[k] && places[k] !== except);
  const dark = useContext(Dark);
  return !list.length ? null : <View style={s.row}>
    {list.map(k => {
      const title = k === "home" ? "Home" : "Work", name = placeAt(net, places[k]!).name;
      return <Tap key={k} label={`${title}, ${name}`} style={[s.box, s.grow, { backgroundColor: dark ? c.darkSoft : c.soft }]} onPress={() => onPick(places[k]!)}>
        <T style={s.bold}>{title}</T><T fine>{name}</T>
      </Tap>;
    })}
  </View>;
}
export default function GoForm({ net, going, aim, places, problem: told, onGo, onCancel, onForget }: {
  net: Network; going: Going | null; /** A destination already picked, which replaces the last trip's. */ aim: string | null; places: Places; /** Why your location couldn't be used, if we tried. */ problem: string | null;
  onGo(g: Going): void; onCancel(): void; onForget(): void;
}) {
  const [to, setTo] = useState(aim ?? going?.to ?? null), [here, setHere] = useState(!told && (!going || going.from === "here"));
  const [from, setFrom] = useState(going && going.from !== "here" ? going.from : null), [problem, setProblem] = useState("");
  const pending = useRef<(() => { label: string; id: string | null }) | null>(null);
  const submit = () => {
    const typed = pending.current?.();
    const start = typed?.label === "Start at" ? typed.id ?? from : from;
    const end = typed?.label === "Going to" ? typed.id ?? to : to;
    if (!here && !start) return setProblem("Pick where you'll start from.");
    if (!end) return setProblem("Pick where you're going.");
    if (!here && start === end) return setProblem("You're starting and ending at the same place. Change one of them.");
    Keyboard.dismiss();
    onGo({ to: end, from: here ? "here" : start! });
  };
  const destination = (id: string) => { setTo(id); setProblem(""); };
  return <Pending.Provider value={pending}><View style={s.panel}>
    <View style={s.row}><T accessibilityRole="header" style={[s.heading, s.grow]}>Where to?</T>
      <Tap label="Close" onPress={onCancel} style={{ alignItems: "center" }}><Icon name="close" /></Tap></View>
    <T style={s.semi}>Starting from</T>
    <View style={s.row}>
      {[true, false].map(local => <Button key={String(local)} selected={here === local}
        style={[s.grow, here === local && { backgroundColor: c.sky }]} label={local ? "My location" : "Somewhere else"}
        onPress={() => { setHere(local); setProblem(""); }}>{local && <Icon name="spot" />}</Button>)}
    </View>
    {!here && <>{told && <T style={s.problem} accessibilityRole="alert">{told}</T>}
      <StationPicker net={net} label="Start at" addresses fill value={from} onPick={id => { setFrom(id); setProblem(""); }} /></>}
    <StationPicker net={net} label="Going to" addresses fill value={to} autoFocus={!to} onPick={destination} />
    {!to && <Shortcuts net={net} places={places} onPick={id => { Keyboard.dismiss(); destination(id); }} />}
    {here && <T fine>Finds the best station and works out the walk. Your exact location and the addresses you type stay on this device.</T>}
    {!!problem && <T style={s.problem} accessibilityRole="alert">{problem}</T>}
    <Button primary label="Find my train" onPress={submit} />
    {(places.home || places.work) && <View style={s.row}><T fine>Home and Work are saved on this device only.</T>
      <Button plain label="Forget them" onPress={onForget} /></View>}
  </View></Pending.Provider>;
}
