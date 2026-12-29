import Svg, { Circle, G, Path, Text } from "react-native-svg";
import { Tap } from "./controls";
import { fonts } from "./theme";
import { useMemo } from "react";
import { boardAt, leaveAt, pathOf, pieces, routeKey } from "@/lib/journey";
import { stretches } from "@/lib/map/plain";
import type { Network } from "@/lib/network";
import type { Route } from "@/lib/plan";

type XY = [number, number];
const SIZE = 132, EDGE = 17;
const path = (pts: XY[]) => "M" + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L");

/** Moves numbers that would cover each other just far enough to read both. */
function apart(marks: XY[], room = 18) {
  for (let pass = 0; pass < 12; pass++) for (let i = 0; i < marks.length; i++) for (let j = i + 1; j < marks.length; j++) {
    const [a, b] = [marks[i], marks[j]], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); if (d >= room) continue;
    const [ux, uy] = d > 0.5 ? [dx / d, dy / d] : [1, 0], push = (room - d) / 2;
    a[0] -= ux * push; a[1] -= uy * push; b[0] += ux * push; b[1] += uy * push;
  }
  for (const m of marks) for (const k of [0, 1]) m[k] = Math.max(10, Math.min(SIZE - 10, m[k]));
}

/** The whole trip in one small picture, north at the top: your trains in colour, everything else faint. The numbers match the list beside it. */
export default function TripMap({ net, route, walks, leg, onShow }: {
  net: Network; route: Route; /** The ways on foot. */ walks: XY[][]; /** The train you're on now, or null to show them all alike. */ leg: number | null; onShow(): void;
}) {
  const key = routeKey(route), others = useMemo(() => stretches(net, 8), [net]);
  const drawing = useMemo(() => {
    const legs = pathOf(route).map((p) => pieces(p, 4)), all = [...legs.flatMap((l) => l.flatMap((p) => p.points)), ...walks.flat()];
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const m = Math.max(900, x1 - x0, y1 - y0) / (SIZE - EDGE * 2), at = ([x, y]: XY): XY => [SIZE / 2 + (x - (x0 + x1) / 2) / m, SIZE / 2 - (y - (y0 + y1) / 2) / m];
    const near = ([x, y]: XY) => x > -20 && y > -20 && x < SIZE + 20 && y < SIZE + 20;
    const last = route.legs[route.legs.length - 1], marks = [...route.legs.map((l) => boardAt(net, l)), leaveAt(net, last)].map((s) => at([s.x, s.y]));
    apart(marks);
    // Changing between two stations: the bit on foot from one to the other.
    const across = route.legs.slice(1).map((l, i) => [leaveAt(net, route.legs[i]), boardAt(net, l)]).filter(([a, b]) => a.id !== b.id).map((p) => p.map((s) => at([s.x, s.y])));
    return { faint: others.map((s) => s.points.map(at)).filter((s) => s.some(near)).map(path).join(""), legs: legs.map((l) => ({ color: l[0].color, d: l.map((p) => path(p.points.map(at))).join("") })), feet: [...walks.map((w) => w.map(at)), ...across].filter((w) => w.length > 1).map(path).join(""), marks };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [net, key, walks, others]);
  return (
    <Tap label="Show the whole trip on the map" onPress={onShow}
      style={{ alignSelf: "center", borderRadius: 10, overflow: "hidden", backgroundColor: "#eef2f2" }}>
      <Svg viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE} accessible={false} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <Path d={drawing.faint} stroke="#c9d3d5" strokeWidth="1.6" />
        <Path d={drawing.feet} stroke="#0b78b6" strokeWidth="3" strokeDasharray="0.1 5" />
        {drawing.legs.map((l, i) => <G key={i} opacity={leg === null || leg === i ? 1 : 0.4}><Path d={l.d} stroke="#fff" strokeWidth="8" /><Path d={l.d} stroke={l.color} strokeWidth="5" /></G>)}
        {drawing.marks.map(([x, y], i) => <G key={i}><Circle cx={x} cy={y} r="8" fill="#13222a" stroke="#fff" strokeWidth="1.5" /><Text fontFamily={fonts.bold} textAnchor="middle" fill="#fff" fontSize={10} x={x} y={y + 3.6}>{i + 1}</Text></G>)}
      </Svg>
    </Tap>
  );
}
