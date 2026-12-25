"use client";
import type { Walk } from "@/lib/walk";
import { Icon } from "./bits";

/** Feet for what you can see, miles for what you can't. */
export function far(metres: number) {
  const feet = metres * 3.281;
  return feet < 950 ? `${Math.max(50, Math.round(feet / 50) * 50)} ft` : `${(metres / 1609.34).toFixed(1)} mi`;
}

/** An arrow the way you turn, with straight ahead pointing up. A dot marks where a walk starts and ends. */
function Turn({ by }: { by: number | null }) {
  return (
    <svg className="turn" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {by === null ? <circle cx="10" cy="10" r="4" /> : <path d="M10 16V4M5.500 8.500L10 4l4.500 4.500" transform={`rotate(${-Math.round(by / 45) * 45} 10 10)`} />}
    </svg>
  );
}

/** One or two walks: to the train, and from it to the door. */
export default function WalkPanel({ parts, onShow, onClose }: { parts: { from: string | null; to: string; walk: Walk }[]; onShow(w: Walk): void; onClose(): void }) {
  return (
    <section className="panel walk" aria-label="Walking directions">
      <div className="panel-head"><h2>{parts.length > 1 ? "Your walks" : `Walk to ${parts[0].to}`}</h2><button className="round" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
      <div className="parts">
        {parts.map(({ from, to, walk }) => (
          <div key={to}>
            {parts.length > 1 && <h3>{from ? `${from} to ${to}` : `To ${to}`}</h3>}
            <p>{walk.minutes} min, {far(walk.metres)}{parts.length > 1 && <> <button type="button" className="link" onClick={() => onShow(walk)}>Show on map</button></>}</p>
            <ol>{walk.steps.map((s, i) => <li key={i}><Turn by={s.turn} /><span>{s.text}</span><span>{far(s.metres)}</span></li>)}
              <li><Turn by={null} /><span>Arrive at {to}</span></li></ol>
          </div>
        ))}
      </div>
      <p className="fine">Streets and paths from OpenStreetMap. Closures and event gates aren&apos;t shown, so follow the signs where you are.</p>
    </section>
  );
}
