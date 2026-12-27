"use client";
import { useState } from "react";
import type { Network } from "@/lib/network";
import type { Going, Places } from "@/lib/trip";
import { placeAt } from "@/lib/start";
import { Icon } from "./bits";
import StationPicker from "./StationPicker";

/** Home and Work as one-tap destinations. Shows only what has been saved. */
export function Shortcuts({ net, places, except, onPick }: { net: Network; places: Places; except?: string | null; onPick(id: string): void }) {
  const list = (["home", "work"] as const).filter((k) => places[k] && places[k] !== except);
  return !list.length ? null : (
    <div className="shortcuts">
      {list.map((k) => (
        <button key={k} type="button" onClick={() => onPick(places[k]!)}>
          <b>{k === "home" ? "Home" : "Work"}</b><span>{placeAt(net, places[k]!).name}</span>
        </button>
      ))}
    </div>
  );
}

/** Where to, and from where. No sums: the walk is worked out from where you are. */
export default function GoForm({ net, going, aim, places, problem: told, onGo, onCancel, onForget }: {
  net: Network; going: Going | null; /** A destination already picked, which replaces the last trip's. */ aim: string | null; places: Places; /** Why your location couldn't be used, if we tried. */ problem: string | null;
  onGo(g: Going): void; onCancel(): void; onForget(): void;
}) {
  const [to, setTo] = useState(aim ?? going?.to ?? null), [here, setHere] = useState(!told && (!going || going.from === "here"));
  const [from, setFrom] = useState(going && going.from !== "here" ? going.from : null), [problem, setProblem] = useState("");
  return (
    <form className="panel form" onSubmit={(e) => {
      e.preventDefault();
      if (!to) return setProblem("Pick where you're going first.");
      if (!here && !from) return setProblem("Pick where you'll start from.");
      if (!here && from === to) return setProblem("You're starting and ending at the same place. Change one of them.");
      onGo({ to, from: here ? "here" : from! });
    }}>
      <div className="panel-head"><h2>Where to?</h2><button type="button" className="round" aria-label="Close" onClick={onCancel}><Icon name="close" /></button></div>
      <StationPicker net={net} label="Going to" addresses fill value={to} autoFocus={!to} onPick={(id) => { setTo(id); setProblem(""); }} />
      {!to && <Shortcuts net={net} places={places} onPick={(id) => { setTo(id); setProblem(""); }} />}
      <fieldset className="where">
        <legend>Starting from</legend>
        <button type="button" aria-pressed={here} onClick={() => { setHere(true); setProblem(""); }}><Icon name="spot" />My location</button>
        <button type="button" aria-pressed={!here} onClick={() => { setHere(false); setProblem(""); }}>Somewhere else</button>
      </fieldset>
      {here
        ? <p className="fine">Finds the best station and works out the walk. Your exact location and the addresses you type stay on this device.</p>
        : <>{told && <p className="problem" role="alert">{told}</p>}<StationPicker net={net} label="Start at" addresses fill value={from} onPick={(id) => { setFrom(id); setProblem(""); }} /></>}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <button className="primary">Find my train</button>
      {(places.home || places.work) && <p className="fine">Home and Work are saved on this device only. <button type="button" className="link" onClick={onForget}>Forget them</button></p>}
    </form>
  );
}
