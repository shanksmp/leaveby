import { Text, View } from "react-native";
import { Button, T, Tap } from "./controls";
import { s } from "./theme";
import { useEffect, useMemo, useState } from "react";
import { LINES } from "@/lib/lines";
import type { Network } from "@/lib/network";
import { branchOf, closest, FAR, type Spot } from "@/lib/start";
import { walks } from "@/lib/walk";
import { LineDots } from "./bits";
import { far } from "./WalkPanel";

/** The stations nearest to a spot, by the real walk along the streets once that has been worked out. */
export default function Closest({ net, spot, from, onPick, onGo }: { net: Network; spot: Spot; /** An address, or null for where you are. */ from: string | null; onPick(id: string): void; /** Plans a trip to the address, asking where from. */ onGo: (() => void) | null }) {
  const near = useMemo(() => closest(net, spot), [net, spot]), reachable = near[0].walk <= FAR;
  const [real, setReal] = useState<{ spot: Spot; ways: Record<string, { minutes: number; metres: number }> } | null>(null);
  useEffect(() => {
    if (!reachable) return;
    let on = true; walks(spot, near).then((ways) => on && setReal({ spot, ways }), (e) => { console.warn("[walk]", e); if (on) setReal({ spot, ways: {} }); });
    return () => { on = false; };
  }, [spot, near, reachable]);
  const here = from ?? "you", go = onGo && <Button primary onPress={onGo} label={`Go to ${here}`} />;
  if (!reachable) {
    const first = near[0], miles = Math.round(first.metres / 1609);
    const message = `No 'L' station is within a half-hour walk of ${here}. The closest is ${first.name}, about ${miles.toLocaleString("en-US")} ${miles === 1 ? "mile" : "miles"} away.`;
    return <>{go}<Tap label={message} onPress={() => onPick(first.id)}>
      <T fine>No &apos;L&apos; station is within a half-hour walk of {here}. The closest is <Text style={s.link}>{first.name}</Text>, about {miles.toLocaleString("en-US")} {miles === 1 ? "mile" : "miles"} away.</T>
    </Tap></>;
  }
  if (real?.spot !== spot) return <>{go}<T fine accessibilityLiveRegion="polite">Working out the walks…</T></>;
  const list = near.map((s) => ({ ...s, walk: real.ways[s.id]?.minutes ?? s.walk, metres: real.ways[s.id]?.metres ?? s.metres })).filter((s) => s.walk <= FAR).sort((a, b) => a.walk - b.walk || a.metres - b.metres).slice(0, 5);
  return <>{go}<T style={s.sub}>Closest to {here}</T>
    {list.map(a => {
      const note = a.lines.map(l => LINES[l].name).join(", ") + (branchOf(a.id) ? `, ${branchOf(a.id)}` : "");
      return <Tap key={a.id} label={`${a.name}, ${note}, ${a.walk} min, ${far(a.metres)}`} style={[s.row, s.item]} onPress={() => onPick(a.id)}>
        <View style={s.grow}><T style={s.bold}>{a.name}</T><T fine>{note}</T></View>
        <LineDots lines={a.lines} /><View style={{ maxWidth: "100%" }}><T style={s.bold}>{a.walk} min</T><T fine>{far(a.metres)}</T></View>
      </Tap>;
    })}
    <T fine>Walking times. Tap a station for its next trains.</T>
  </>;
}
