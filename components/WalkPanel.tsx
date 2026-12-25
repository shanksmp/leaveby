"use client";
import type { Walk } from "@/lib/walk";
import { Icon } from "./bits";

/** Feet for what you can see, miles for what you can't. */
export function far(metres: number) {
  const feet = metres * 3.281;
  return feet < 950 ? `${Math.max(50, Math.round(feet / 50) * 50)} ft` : `${(metres / 1609.34).toFixed(1)} mi`;
}

export default function WalkPanel({ walk, to, onClose }: { walk: Walk; to: string; onClose(): void }) {
  return (
    <section className="panel walk" aria-label="Walking directions">
      <div className="panel-head"><h2>Walk to {to}</h2><button className="round" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
      <p>{walk.minutes} min, {far(walk.metres)}</p>
      <ol>{walk.steps.map((s, i) => <li key={i}><span>{s.text}</span><span>{far(s.metres)}</span></li>)}</ol>
      <p className="fine">Streets and paths from OpenStreetMap. Closures and event gates aren&apos;t shown, so follow the signs where you are.</p>
    </section>
  );
}
