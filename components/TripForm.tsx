"use client";
import { useState } from "react";
import type { Network } from "@/lib/network";
import type { Trip } from "@/lib/trip";
import { Icon } from "./bits";
import StationPicker from "./StationPicker";

function Minutes({ label, value, onChange }: { label: string; value: number; onChange(n: number): void }) {
  return (
    <div className="minutes" role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" aria-label="One minute less" onClick={() => onChange(Math.max(0, value - 1))}><Icon name="minus" /></button>
      <output>{value} min</output>
      <button type="button" aria-label="One minute more" onClick={() => onChange(Math.min(45, value + 1))}><Icon name="plus" /></button>
    </div>
  );
}

export default function TripForm({ net, trip, onSave, onCancel, onRemove }: { net: Network; trip: Trip | null; onSave(t: Trip): void; onCancel(): void; onRemove(): void }) {
  const [home, setHome] = useState(trip?.home ?? null), [work, setWork] = useState(trip?.work ?? null);
  const [homeWalk, setHomeWalk] = useState(trip?.homeWalk ?? 6), [workWalk, setWorkWalk] = useState(trip?.workWalk ?? 4), [problem, setProblem] = useState("");
  return (
    <form className="panel form" onSubmit={(e) => {
      e.preventDefault();
      if (!home || !work) return setProblem("Pick both stations first.");
      if (home === work) return setProblem("Home and work are the same station. Change one of them.");
      onSave({ home, work, homeWalk, workWalk });
    }}>
      <div className="panel-head"><h2>Your trip</h2><button type="button" className="round" aria-label="Close" onClick={onCancel}><Icon name="close" /></button></div>
      <StationPicker net={net} label="Station near home" value={home} onPick={(id) => { setHome(id); setProblem(""); }} />
      <Minutes label="Walk from home" value={homeWalk} onChange={setHomeWalk} />
      <StationPicker net={net} label="Station near work" value={work} onPick={(id) => { setWork(id); setProblem(""); }} />
      <Minutes label="Walk from work" value={workWalk} onChange={setWorkWalk} />
      {problem && <p className="problem" role="alert">{problem}</p>}
      <button className="primary">Save trip</button>
      <p className="fine">Saved on this device only.{trip && <> <button type="button" className="link" onClick={onRemove}>Remove this trip</button></>}</p>
    </form>
  );
}
