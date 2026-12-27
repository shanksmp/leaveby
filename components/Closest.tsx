"use client";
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
  const here = from ?? "you", go = onGo && <button type="button" className="primary go-there" onClick={onGo}>Go to {here}</button>;
  if (!reachable) return <>{go}<p className="fine closest-none">No &apos;L&apos; station is within a half-hour walk of {here}. The closest is <button type="button" className="link" onClick={() => onPick(near[0].id)}>{near[0].name}</button>, about {Math.round(near[0].metres / 1609).toLocaleString("en-US")} {Math.round(near[0].metres / 1609) === 1 ? "mile" : "miles"} away.</p></>;
  if (real?.spot !== spot) return <>{go}<p className="fine closest-none" role="status">Working out the walks…</p></>;
  const list = near.map((s) => ({ ...s, walk: real.ways[s.id]?.minutes ?? s.walk, metres: real.ways[s.id]?.metres ?? s.metres })).filter((s) => s.walk <= FAR).sort((a, b) => a.walk - b.walk || a.metres - b.metres).slice(0, 5);
  return (
    <>{go}<div className="closest">
      <h3>Closest to {here}</h3>
      <ol>
        {list.map((s) => (
          <li key={s.id}><button type="button" onClick={() => onPick(s.id)}>
            <span><b>{s.name}</b><small>{s.lines.map((l) => LINES[l].name).join(", ")}{branchOf(s.id) && `, ${branchOf(s.id)}`}</small></span>
            <LineDots lines={s.lines} /><span className="walkmin"><b>{s.walk} min</b><small>{far(s.metres)}</small></span>
          </button></li>
        ))}
      </ol>
      <p className="fine">Walking times. Tap a station for its next trains.</p>
    </div></>
  );
}
