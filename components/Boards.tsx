"use client";
import { fullName } from "@/lib/start";
import { clock } from "@/lib/chicago";
import { LINES, lineName } from "@/lib/lines";
import type { Busy } from "@/lib/busy";
import type { Station } from "@/lib/network";
import type { Alert, Arrival, LineId, StationArrivals, TrainReport } from "@/lib/types";
import { AlertRow } from "./Alerts";
import { blind, CAUSES, type Feed } from "@/lib/fresh";
import { AskCta, NoTimes, OldTimes, Updated, Icon, LineDots } from "./bits";

const due = (at: number, now: number) => { const m = Math.round((at - now) / 60e3); return m < 1 ? "Due" : `${m} min`; };

export function StationBoard({ station, feed, now, holidays, alerts, busy, onClose, onRide, onAlerts, onGo, onUpdate }: {
  station: Station; feed: Feed & { old: boolean }; now: number; holidays: Record<string, number>; alerts: Alert[]; busy: Busy | null; onClose(): void; onRide(id: string): void; onAlerts(): void; /** Plans a trip to this station, asking where from. */ onGo(): void; onUpdate(): Promise<boolean>;
}) {
  const { data, asOf, old } = feed;
  const groups = new Map<string, { line: LineId; dest: string; list: Arrival[] }>();
  for (const a of data?.arrivals ?? []) {
    if (a.at < now - 20e3) continue;
    const k = `${a.line}|${a.dest}`;
    if (!groups.has(k)) groups.set(k, { line: a.line, dest: a.dest, list: [] });
    groups.get(k)!.list.push(a);
  }
  const lost = blind(feed, !groups.size);
  return (
    <section className="panel board" aria-label={`Next trains at ${fullName(station)}`}>
      <div className="panel-head">
        <h2>{fullName(station)}</h2><LineDots lines={station.lines} />
        <button className="round" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </div>
      {alerts.length > 0 && <div className="alert-rows">{alerts.map((a) => <AlertRow key={a.id} alert={a} onOpen={onAlerts} />)}</div>}
      {busy && (
        <div className="busy">
          <span className="bars" aria-hidden="true">{[1, 2, 3, 4].map((n) => <i key={n} className={n <= busy.level ? "on" : ""} />)}</span>
          <p><b>{busy.label}</b><small>{busy.detail}</small></p>
        </div>
      )}
      {lost ? <div className="empty"><b>{CAUSES[lost].title}</b><NoTimes why={lost} asOf={asOf} now={now} holidays={holidays} /></div> : !data || (old && !groups.size) ? <p className="empty">Loading the next trains…</p> : old && asOf !== null && <OldTimes why={feed.failed ?? "waiting"} asOf={asOf} onUpdate={onUpdate} />}
      {!lost && data && !old && !groups.size && <><p className="empty">CTA isn&apos;t listing any trains here right now. We&apos;ll keep checking.</p><AskCta now={now} holidays={holidays} /></>}
      <ul>
        {[...groups.values()].map((g) => (
          <li key={g.line + g.dest}>
            <button onClick={() => onRide(`${g.line}-${g.list[0].run}`)} style={{ "--line": LINES[g.line].color } as React.CSSProperties}>
              <span className="to"><b>{g.dest}</b><small>{lineName(g.line)}{g.list[0].delayed ? ", running late" : g.list[0].scheduled ? ", scheduled time" : ""}</small></span>
              <span className="mins"><b>{due(g.list[0].at, now)}</b><small>{g.list.length > 1 ? `then ${g.list.slice(1, 3).map((a) => Math.max(1, Math.round((a.at - now) / 60e3))).join(", ")} min` : clock(g.list[0].at)}</small></span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="near-me" onClick={onGo}>Go to {station.name}</button>
      {data && !old && asOf !== null && <Updated asOf={asOf} now={now} onUpdate={onUpdate} />}
      <p className="fine">{station.step ? (alerts.some((a) => a.kind === "elevator") ? "Step-free station, but see the elevator alert above." : "Step-free access.") : "No step-free access."} Tap a row to find that train.</p>
    </section>
  );
}

export function TrainCard({ train, next, now, onClose, onStation }: {
  train: TrainReport; next: Station | undefined; now: number; onClose(): void; onStation(id: string): void;
}) {
  return (
    <section className="panel ride" aria-label="Selected train" style={{ "--line": LINES[train.line].color } as React.CSSProperties}>
      <div className="panel-head">
        <h2>{lineName(train.line)} to {train.dest}</h2>
        <button className="round" aria-label="Get off this train" onClick={onClose}><Icon name="close" /></button>
      </div>
      <p className="next">
        <span>Next stop</span>
        {next && <button className="link" onClick={() => onStation(next.id)}>{fullName(next)}</button>}
        <b>{train.arrives < now + 20e3 ? "Arriving" : due(train.arrives, now)}</b>
      </p>
      <p className="fine">Run {train.run}. {train.delayed ? "Reported running late. " : ""}Position is approximate.</p>
      <p className="fine">Drag or twist the map to look around the train.</p>
    </section>
  );
}
