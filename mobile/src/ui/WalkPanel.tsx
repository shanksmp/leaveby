import { View } from "react-native";
import { T, Button, Tap } from "./controls";
import { colors as c, s } from "./theme";
import Svg, { Circle, Path } from "react-native-svg";
import type { Walk } from "@/lib/walk";
import { Icon } from "./bits";

/** Feet for what you can see, miles for what you can't. */
export function far(metres: number) {
  const feet = metres * 3.281;
  return feet < 950 ? `${Math.max(50, Math.round(feet / 50) * 50)} ft` : `${(metres / 1609.34).toFixed(1)} mi`;
}

/** An arrow the way you turn, with straight ahead pointing up. A dot marks where a walk starts and ends. */
export function Turn({ by, color = c.blue, size = 20 }: { by: number | null; color?: string; size?: number }) {
  return (
    <Svg viewBox="0 0 20 20" width={size} height={size} accessible={false} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {by === null ? <Circle cx="10" cy="10" r="4" /> : <Path d="M10 16V4M5.500 8.500L10 4l4.500 4.500" transform={`rotate(${-Math.round(by / 45) * 45} 10 10)`} />}
    </Svg>
  );
}

/** One or two walks: to the train, and from it to the door. */
export default function WalkPanel({ parts, onShow, onClose }: { parts: { from: string | null; to: string; walk: Walk }[]; onShow(w: Walk): void; onClose(): void }) {
  return (
    <View style={s.panel}>
      <View style={s.row}><T accessibilityRole="header" style={[s.heading, s.grow]}>{parts.length > 1 ? "Your walks" : `Walk to ${parts[0].to}`}</T><Tap label="Close" onPress={onClose} style={{ alignItems: "center" }}><Icon name="close" /></Tap></View>
      <View style={s.stack}>
        {parts.map(({ from, to, walk }) => (
          <View style={s.stack} key={to}>
            {parts.length > 1 && <T style={s.sub}>{from ? `${from} to ${to}` : `To ${to}`}</T>}
            <View style={s.row}><T>{walk.minutes} min, {far(walk.metres)}</T>{parts.length > 1 && <Button plain label="Show on map" onPress={() => onShow(walk)} />}</View>
            {walk.steps.map((step, i) => <View key={i} style={[s.row, s.item]}><Turn by={step.turn} /><T style={s.grow}>{step.text}</T><T fine>{far(step.metres)}</T></View>)}
              <View style={[s.row, s.item]}><Turn by={null} /><T style={s.grow}>Arrive at {to}</T></View>
          </View>
        ))}
      </View>
      <T fine>Streets and paths from OpenStreetMap. Closures and event gates aren&apos;t shown, so follow the signs where you are.</T>
    </View>
  );
}
