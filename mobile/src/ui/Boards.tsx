import { View } from "react-native";
import { T, Button, Tap } from "./controls";
import { colors as c, s } from "./theme";
import { fullName } from "@/lib/start";
import { clock } from "@/lib/chicago";
import { LINES, lineName } from "@/lib/lines";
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

export function TrainCard({ train, next, now, onClose, onStation }: {
  train: TrainReport; next: Station | undefined; now: number; onClose(): void; onStation(id: string): void;
}) {
  return (
    <View style={[s.panel, { borderTopWidth: 9, borderTopColor: LINES[train.line].color }]}>
      <View style={s.row}>
        <T accessibilityRole="header" style={[s.heading, s.grow]}>{lineName(train.line)} to {train.dest}</T>
        <Tap label="Get off this train" onPress={onClose} style={{ alignItems: "center" }}><Icon name="close" /></Tap>
      </View>
      <View style={s.row}>
        <T>Next stop</T>
        {next && <Button plain label={fullName(next)} onPress={() => onStation(next.id)} />}
        <T style={s.heading}>{train.arrives < now + 20e3 ? "Arriving" : due(train.arrives, now)}</T>
      </View>
      <T fine>Run {train.run}. {train.delayed ? "Reported running late. " : ""}Position is approximate.</T>
      <T fine>Drag or twist the map to look around the train.</T>
    </View>
  );
}
