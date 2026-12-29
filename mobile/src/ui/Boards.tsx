import { useState } from "react";
import { View } from "react-native";
import { T, Button, Tap } from "./controls";
import { colors as c, s } from "./theme";
import { fullName } from "@/lib/start";
import { clock } from "@/lib/chicago";
import { LINES, lineName } from "@/lib/lines";
import type { Coming } from "@/lib/guide";
import type { Busy } from "@/lib/busy";
import type { Station } from "@/lib/network";
import type { Alert, Arrival, LineId, TrainReport } from "@/lib/types";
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
    <View style={s.panel}>
      <View style={s.row}>
        <T accessibilityRole="header" style={[s.heading, s.grow]}>{fullName(station)}</T><LineDots lines={station.lines} />
        <Tap label="Close" onPress={onClose} style={{ alignItems: "center" }}><Icon name="close" /></Tap>
      </View>
      {alerts.length > 0 && <View style={s.stack}>{alerts.map((a) => <AlertRow key={a.id} alert={a} onOpen={onAlerts} />)}</View>}
      {busy && (
        <View style={s.row}>
          <View style={[s.row, { alignItems: "flex-end", gap: 3 }]}>
            {[1, 2, 3, 4].map(n => <View key={n} style={{ width: 5, height: 6 * n, backgroundColor: n <= busy.level ? c.ink : c.rule }} />)}
          </View>
          <View style={s.grow}><T style={s.bold}>{busy.label}</T><T fine>{busy.detail}</T></View>
        </View>
      )}
      {lost ? <View style={s.stack}><T style={s.bold}>{CAUSES[lost].title}</T><NoTimes why={lost} asOf={asOf} now={now} holidays={holidays} /></View> : !data || (old && !groups.size) ? <T>Loading the next trains…</T> : old && asOf !== null && <OldTimes why={feed.failed ?? "waiting"} asOf={asOf} onUpdate={onUpdate} />}
      {!lost && data && !old && !groups.size && <><T>CTA isn&apos;t listing any trains here right now. We&apos;ll keep checking.</T><AskCta now={now} holidays={holidays} /></>}
      {[...groups.values()].map(g => {
        const a = g.list[0], time = due(a.at, now);
        const note = lineName(g.line) + (a.delayed ? ", running late" : a.scheduled ? ", scheduled time" : "");
        const later = g.list.length > 1 ? `then ${g.list.slice(1, 3).map(a => Math.max(1, Math.round((a.at - now) / 60e3))).join(", ")} min` : clock(a.at);
        return <Tap key={g.line + g.dest} label={`${g.dest}, ${note}, ${time}, ${later}`} onPress={() => onRide(`${g.line}-${a.run}`)}
          style={[s.row, s.item, { borderLeftWidth: 6, borderLeftColor: LINES[g.line].color, paddingLeft: 10 }]}>
          <View style={s.grow}><T style={s.sub}>{g.dest}</T><T fine>{note}</T></View>
          <View style={{ alignItems: "flex-end", maxWidth: "100%" }}><T style={s.heading}>{time}</T><T fine>{later}</T></View>
        </Tap>;
      })}
      <Button label={`Go to ${station.name}`} onPress={onGo} />
      {data && !old && asOf !== null && <Updated asOf={asOf} now={now} onUpdate={onUpdate} />}
      <T fine>{station.step ? (alerts.some((a) => a.kind === "elevator") ? "Step-free station, but see the elevator alert above." : "Step-free access.") : "No step-free access."} Tap a row to find that train.</T>
    </View>
  );
}

/** The train you're following: where it stops next, and when. */
export function TrainCard({ train, stops, now, front, onFront, onClose, onStation, onSafety }: {
  train: TrainReport; stops: Coming[]; now: number; /** Looking out of the front, or null on the flat map. */ front: boolean | null; onFront(): void; onClose(): void; onStation(id: string): void; onSafety(): void;
}) {
  const [all, setAll] = useState(false), color = LINES[train.line].color, soon = (x: Coming) => (x.at < now + 20e3 ? "Arriving" : `${x.sure ? "" : "about "}${Math.max(1, Math.round((x.at - now) / 60e3))} min`);
  const dot = (first: boolean) => <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 3, borderColor: color, backgroundColor: first ? color : c.paper }} />;
  return (
    <View style={[s.panel, { borderTopWidth: 9, borderTopColor: color }]}>
      <View style={[s.row, { flexWrap: "nowrap" }]}>
        <T accessibilityRole="header" style={[s.heading, { flex: 1 }]} maxFontSizeMultiplier={1.5}>{lineName(train.line)} to {train.dest}</T>
        <Tap label="Stop following this train" onPress={onClose} style={{ alignItems: "center" }}><Icon name="close" /></Tap>
      </View>
      {train.delayed && <T style={s.bold}>Reported running late.</T>}
      {!all && stops.length > 0 && <View style={{ flexDirection: "row" }}>
        <View style={{ position: "absolute", left: 6, right: stops.length > 3 ? 0 : `${100 / Math.min(3, stops.length)}%`, top: 5, height: 4, backgroundColor: color }} />
        {stops.slice(0, 3).map((x, i) => <Tap key={x.id} label={`${x.name}, ${soon(x)}`} onPress={() => onStation(x.id)} style={{ flex: 1, justifyContent: "flex-start", paddingRight: 8, gap: 4 }}>
          {dot(!i)}<T style={s.semi} maxFontSizeMultiplier={1.3}>{x.name}</T><T fine maxFontSizeMultiplier={1.3}>{soon(x)}</T></Tap>)}
      </View>}
      {all && <View>{stops.map((x, i) => <Tap key={`${x.id}${i}`} label={`${x.name}, ${soon(x)}`} onPress={() => onStation(x.id)} style={[s.row, { flexWrap: "nowrap" }]}>
        {i < stops.length - 1 && <View style={{ position: "absolute", left: 5, top: 22, height: "100%", width: 4, backgroundColor: color }} />}
        {dot(!i)}<T style={[s.grow, !i && s.bold]}>{x.name}</T><T>{soon(x)}</T></Tap>)}</View>}
      <View style={s.row}>
        {front !== null && <Button primary style={s.grow} onPress={onFront} label={front ? "See from outside" : "Ride up front"} />}
        <Button style={s.grow} onPress={onSafety} label="Safety help" />
      </View>
      {stops.length > 3 && <Button plain onPress={() => setAll(!all)} label={all ? "Show fewer stops" : `All ${stops.length} stops`} />}
      <T fine>Run {train.run}. Position is approximate. &quot;About&quot; times come from the usual running time.</T>
    </View>
  );
}
