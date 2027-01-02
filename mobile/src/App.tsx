import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaProvider, initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import { useFonts } from "expo-font";
import { BigShoulders_700Bold } from "@expo-google-fonts/big-shoulders/700Bold";
import { BigShoulders_800ExtraBold } from "@expo-google-fonts/big-shoulders/800ExtraBold";
import { InstrumentSans_400Regular } from "@expo-google-fonts/instrument-sans/400Regular";
import { InstrumentSans_600SemiBold } from "@expo-google-fonts/instrument-sans/600SemiBold";
import { InstrumentSans_700Bold } from "@expo-google-fonts/instrument-sans/700Bold";
import { stationAlerts } from "@/lib/alerts";
import { usuallyBusy } from "@/lib/busy";
import { OLD } from "@/lib/fresh";
import { boardAt, boarding, loadTrip, pieces } from "@/lib/journey";
import { lineName } from "@/lib/lines";
import { decodeNetwork, type RawNetwork } from "@/lib/network";
import { readAddress } from "@/lib/address";
import { nextStops, strayed, type Guide } from "@/lib/guide";
import { closest, doorAt, placeAt, type Spot } from "@/lib/start";
import { likely, loadGoing, loadPlaces, savePlaces, type Places } from "@/lib/trip";
import type { AlertList, Snapshot } from "@/lib/types";
import { useFeeds, useTrip } from "@/lib/use-trip";
import { getJson, HOST, locate, useFacing, useFollow, usePoll } from "./host";
import type { MapNews, MapOrder } from "./map-talk";
import { useRiders } from "./reports";
import TrainMap, { type MapHandle } from "./TrainMap";
import About from "./ui/About";
import { AlertsPanel } from "./ui/Alerts";
import { StationBoard, TrainCard } from "./ui/Boards";
import CommuteSign from "./ui/CommuteSign";
import { AllReports, Reports } from "./ui/Reports";
import Safety from "./ui/Safety";
import FindPanel from "./ui/FindPanel";
import GoForm from "./ui/GoForm";
import StartCard from "./ui/StartCard";
import TripGo from "./ui/TripGo";
import TripSteps from "./ui/TripSteps";
import WalkPanel from "./ui/WalkPanel";
import { Icon } from "./ui/bits";

type Show = { kind: "none" } | /** The first screen, with a trip still going. */ { kind: "home" } | { kind: "plan"; to?: string } | { kind: "find"; near?: boolean } | { kind: "about" } | { kind: "alerts" } | { kind: "walk" } | { kind: "map" } | { kind: "station"; id: string } | { kind: "train"; id: string; /** Looking out of the front. */ front?: boolean } | { kind: "safety"; back: Show };
const net = decodeNetwork(require("../../public/network.json") as RawNetwork); // inside the app, so the first screen never waits for it
const valid = (id: string) => net.byId.has(id) || readAddress(id) !== null;
const INK = "#13222a", PAPER = "#fbfcfb";

export default function App() {
  const [loaded, failed] = useFonts({ BigShoulders_700Bold, BigShoulders_800ExtraBold, InstrumentSans_400Regular, InstrumentSans_600SemiBold, InstrumentSans_700Bold });
  const [calm, setCalm] = useState<boolean | null>(null);
  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setCalm, () => setCalm(false)); }, []);
  return <SafeAreaProvider initialMetrics={initialWindowMetrics}><StatusBar style="dark" />{(loaded || failed) && calm !== null ? <Main calm={calm} /> : <View style={s.app} />}</SafeAreaProvider>;
}

function Main({ calm }: { calm: boolean }) {
  const safe = useSafeAreaInsets(), { height } = useWindowDimensions(), map = useRef<MapHandle>(null), order = useCallback((o: MapOrder) => map.current?.order(o), []);
  const [places, setPlaces] = useState<Places>(() => loadPlaces(valid)), [snap, setSnap] = useState<Snapshot | null>(null), [snapAt, setSnapAt] = useState(0), [now, setNow] = useState(Date.now);
  const [view, setView] = useState<Show>({ kind: "none" }), [ready, setReady] = useState(0), [picture, setPicture] = useState(true), [note, setNote] = useState("");
  const [flat, setFlat] = useState(() => localStorage.getItem("leaveby.view") === "2d");
  const [near, setNear] = useState<{ spot: Spot; address: string | null } | "looking" | null>(null), [nearLost, setNearLost] = useState("");
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!note || note.startsWith("Train positions")) return; const t = setTimeout(() => setNote(""), 6000); return () => clearTimeout(t); }, [note]);

  // ---------- live data ----------
  const loadTrains = useMemo(() => () => getJson<Snapshot>("/api/trains").then((x) => { setSnap(x); setSnapAt(Date.now()); setNote((n) => (n.startsWith("Train positions") ? "" : n)); return true; },
    () => { setNote("Train positions aren't updating right now. Trying again shortly."); return false; }), []);
  usePoll(loadTrains);
  const paused = snapAt > 0 && now - snapAt >= OLD, live = snap?.mode === "live";
  const [notices, setNotices] = useState<{ data: AlertList | null; failed: boolean }>({ data: null, failed: false });
  usePoll(useMemo(() => () => { getJson<AlertList>("/api/alerts").then((data) => setNotices({ data, failed: false }), () => setNotices({ data: null, failed: true })); }, []), 60e3);
  const alerts = useMemo(() => notices.data?.alerts ?? [], [notices]), troubles = alerts.filter((a) => a.kind === "trouble").length;

  const riders = useRiders();

  // ---------- the trip ----------
  const t = useTrip(HOST, { net, now, alerts, onLost: () => setView({ kind: "plan" }), onGo: () => setView({ kind: "none" }) });
  const { going, trip, to, from, exit, plan, result, drawn, feet, kerbs, route, lastWalk, stage, origin, target, goal, parts } = t;
  const latest = useRef({ going, view }); latest.current = { going, view };
  useEffect(() => {
    const g = loadGoing(valid); if (g) return t.open(g, loadTrip(net, Date.now()));
    // Never ask for a location out of the blue. If it was allowed before, open straight on the likely trip.
    if (places.home && places.work) Location.getForegroundPermissionsAsync().then((p) => (p.granted ? locate() : null)).then((at) => {
      const id = at && !latest.current.going && latest.current.view.kind === "none" ? likely(net, places, at, Date.now()) : null;
      if (id) t.open({ to: id, from: "here" }, null, at);
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => Promise.all([t.arrivals.refresh(), loadTrains()]).then((ok) => ok[0]);
  const openAlerts = () => setView({ kind: "alerts" }), close = () => setView({ kind: "none" });
  const show = (points: [number, number][]) => order({ do: "show", points });

  // ---------- keep the map in step with the panel ----------
  const [sheet, setSheet] = useState(240), [keys, setKeys] = useState(0);
  useEffect(() => {
    const up = Keyboard.addListener("keyboardWillShow", (e) => setKeys(e.endCoordinates.height)), down = Keyboard.addListener("keyboardWillHide", () => setKeys(0));
    return () => { up.remove(); down.remove(); };
  }, []);
  const padding = { left: 0, right: 0, top: safe.top + 50, bottom: Math.min(height * 0.55, sheet) }, bottom = padding.bottom;
  // On the way: one step at a time, seen through your own eyes unless you'd rather look from above.
  const scene = view.kind === "safety" ? view.back : view; // the map stays put behind the safety panel
  const [eyes, setEyes] = useState(!calm), [long, setLong] = useState(false), started = !!(trip && going && to && scene.kind === "none"), short = started && !long;
  const fix = useFollow(started && stage?.kind === "walk"), foot = stage?.kind === "walk" ? (stage.to ? route : lastWalk) : null, aboard = stage?.kind === "ride" ? trip?.aboard ?? null : null;
  // A wrong turn that lasts a few seconds, not one stray reading, gets a new way from where you are.
  const astray = useRef<{ since: number; asked: number }>({ since: 0, asked: 0 }), { turn } = t;
  useEffect(() => {
    const now = Date.now(), a = astray.current; if (!fix || !foot || !strayed(foot.line, fix)) { a.since = 0; return; }
    a.since ||= now; if (now - a.since > 4000 && now - a.asked > 8000) { a.asked = now; a.since = 0; turn(fix); }
  }, [fix]); // eslint-disable-line react-hooks/exhaustive-deps
  const guide = useMemo((): Guide | null => {
    if (scene.kind === "train" && scene.front && !flat) return { kind: "aboard", train: scene.id };
    if (!short || !eyes || flat || !stage || !trip) return null;
    if (stage.kind === "walk") return foot ? { kind: "walk", line: foot.line, at: fix } : null;
    if (aboard) return { kind: "aboard", train: aboard };
    const leg = trip.route.legs[stage.leg]; return { kind: "wait", pattern: leg.pattern.index, s: leg.pattern.stops[leg.from].s };
  }, [short, eyes, flat, stage?.kind, trip, foot, fix, aboard, scene]); // eslint-disable-line react-hooks/exhaustive-deps
  const guided = guide !== null,  seen = !!aboard && !!snap?.trains.some((x) => `${x.line}-${x.run}` === aboard);
  const stationId = view.kind === "station" ? view.id : null, rideId = scene.kind === "train" ? (scene.front && !flat ? null : scene.id) : short && !guided && seen ? aboard : null;
  const boards = useFeeds(HOST, stationId ? [stationId] : [], now);
  const ends = to ? [from, exit?.station ?? (target ? null : to), ...(drawn?.used ?? [])].filter((x) => x !== null).join() : "", marked = useMemo(() => (ends ? [...new Set(ends.split(","))] : []), [ends]);
  const spotShown = near && near !== "looking" && (view.kind === "find" || view.kind === "station") ? near.spot : origin;
  useEffect(() => { if (ready && !keys) order({ do: "padding", padding, sheet }); }, [ready, bottom, sheet, keys, safe.top]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready && snap) order({ do: "snapshot", snap }); }, [ready, snap, order]);
  useEffect(() => { if (ready) order({ do: "guide", guide }); }, [ready, guide, order]);
  useFacing(ready > 0 && guide?.kind === "walk", (degrees) => order({ do: "facing", degrees }));
  useEffect(() => { if (ready) order({ do: "ride", id: rideId }); }, [ready, rideId, order]);
  useEffect(() => { if (ready) order({ do: "mark", trip: marked, selected: stationId }); }, [ready, marked, stationId, order]);
  useEffect(() => { if (ready) order({ do: "trip", path: drawn?.path.map((p) => ({ ...p, pattern: p.pattern.index })) ?? null, calls: drawn?.calls ?? [] }); }, [ready, drawn, order]);
  useEffect(() => { if (ready) order({ do: "here", at: spotShown }); }, [ready, spotShown, order]);
  useEffect(() => { if (ready) order({ do: "goal", at: target }); }, [ready, target, order]);
  useEffect(() => { if (ready) order({ do: "walk", lines: feet, kerbs }); }, [ready, feet, kerbs, order]);
  const look = useRef(() => {});
  look.current = () => {
    const line = stage?.kind === "walk" ? (stage.to ? route : lastWalk)?.line : stage?.kind === "ride" && drawn ? pieces(drawn.path[stage.leg], 8).flatMap((p) => p.points) : null;
    if (line) show(line); else if (route) show(route.line); else order({ do: "home", id: from });
  };
  const whole = useRef(() => {}); whole.current = () => { if (drawn) show([...drawn.path.flatMap((p) => pieces(p, 8).flatMap((x) => x.points)), ...feet.flat()]); };
  useEffect(() => { if ((trip || goal) && ready && !guided && !rideId && latest.current.view.kind === "none") look.current(); }, [trip, goal, going, ready, guided, rideId]); // eslint-disable-line react-hooks/exhaustive-deps
  const travelled = useRef(false); // a trip that's over leaves the map close up on some bit of track: go back to the whole Loop
  useEffect(() => { if (trip) travelled.current = true; else if (travelled.current && !guided && !rideId) { travelled.current = false; if (!going && ready) order({ do: "home", id: null }); } }, [trip, going, guided, rideId, ready, order]);
  useEffect(() => { if (view.kind === "walk") look.current(); if (view.kind === "map") { whole.current(); return () => look.current(); } }, [view.kind, ready]);
  useEffect(() => { if (ready && stationId) order({ do: "station", id: stationId }); }, [ready, stationId, order]);
  // The home button: always the first screen and the whole Loop. A trip carries on, one tap away.
  const [homes, setHomes] = useState(0), goHome = () => { setView({ kind: going ? "home" : "none" }); setHomes((n) => n + 1); };
  // Runs after the effects above have let go of the train or the first-person view: the map ignores a flight until then.
  useEffect(() => { if (homes && ready) order({ do: "home", id: null }); }, [homes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (scene.kind === "home") return () => look.current(); }, [scene.kind]); // back to the trip, or on to something else

  const onNews = (n: MapNews) => {
    if (n.kind === "ready") { setReady((x) => x + 1); setPicture(true); }
    else if (guided && (n.kind === "train" || n.kind === "station")) return; // a finger looking round isn't a tap on a train
    else if (n.kind === "train") setView({ kind: "train", id: n.id });
    else if (n.kind === "station") { if (net.byId.has(n.id)) setView({ kind: "station", id: n.id }); }
    else if (n.kind === "empty") { if (view.kind === "station") close(); }
    else if (n.kind === "gone") { if (view.kind !== "train") return; close(); setNote("That train finished its run."); }
    else if (n.kind === "slow") { setFlat(true); setNote("Switched to the lighter 2D map to keep things smooth."); }
    else if (n.kind === "picture") setPicture(n.ok);
    else if (__DEV__) console.log("[map]", JSON.stringify(n));
  };
  const ride = (id: string) => {
    if (snap?.trains.some((x) => `${x.line}-${x.run}` === id)) setView({ kind: "train", id });
    else setNote("That train hasn't started its run yet, so it isn't on the map.");
  };
  const nearMe = () => {
    setNear("looking"); setNearLost("");
    locate().then((spot) => setNear((n) => (n === "looking" ? { spot, address: null } : n)), (e: Error) => { setNear((n) => (n === "looking" ? null : n)); setNearLost(e.message.replace("Pick your start station instead.", "Type an address or a station instead.")); });
  };
  const find = (me = false) => { setNear(null); setNearLost(""); setView({ kind: "find", near: me }); if (me) nearMe(); };
  const arrived = () => { t.go(null); setNote("You're there. Have a good one."); };
  // What to tell 911, from the train or station on screen. It stays on the phone.
  const openSafety = () => setView((v) => (v.kind === "safety" ? v.back : { kind: "safety", back: v }));
  const place = () => {
    const on = aboard ?? (scene.kind === "train" ? scene.id : null), x = on && !paused ? snap?.trains.find((y) => `${y.line}-${y.run}` === on) : null;
    if (x) return { train: true, place: on, line: x.line, dest: x.dest, sure: !!aboard, say: `${aboard ? "" : "If you're on the train you're following: "}CTA ${lineName(x.line)} train toward ${x.dest}, next stop ${net.stations[net.byId.get(x.nextStation) ?? -1]?.name ?? "unknown"}, run ${x.run}` };
    const id = scene.kind === "station" ? scene.id : trip && stage?.kind === "ride" ? boardAt(net, trip.route.legs[stage.leg]).id : null;
    if (id) return { train: false, place: id, sure: scene.kind !== "station", say: `CTA ${placeAt(net, id).name} station, ${net.stations[net.byId.get(id)!].lines.map(lineName).join(" and ")}` };
    const at = fix ?? t.spot, near1 = at && closest(net, at, 1)[0]; return near1 ? { train: false, place: near1.metres < 400 ? near1.id : null, sure: false, say: `Near CTA ${near1.name} station` } : null;
  };
  // Reports about the train or station on screen or, on a trip, the train you're on or about to take and where you board.
  const leg = trip && stage?.kind === "ride" ? stage.leg : 0, listed = trip && t.boardNow ? t.arrivals.at(t.boardNow).data : null, coming = listed ? boarding(net, trip!, leg, listed.arrivals, now)[0] : !trip && result?.kind === "go" ? result.option.arrival : null;
  const spots: { place: string; where: string; there: boolean }[] = view.kind === "train" ? [{ place: view.id, where: "On this train", there: view.id === aboard }] : view.kind === "station" ? [{ place: view.id, where: "At this station", there: false }]
    : view.kind !== "none" || !going ? [] : [aboard ? { place: aboard, where: "On your train", there: true } : coming && { place: `${coming.line}-${coming.run}`, where: "On the next train you'd take", there: false },
      !aboard && (t.boardNow ?? from) ? { place: (t.boardNow ?? from)!, where: `At ${placeAt(net, (t.boardNow ?? from)!).name}`, there: stage?.kind === "ride" } : null].filter((x) => !!x);
  const placeName = (p: string) => { const x = snap?.trains.find((y) => `${y.line}-${y.run}` === p); return x ? `${lineName(x.line)} to ${x.dest}, next stop ${net.stations[net.byId.get(x.nextStation) ?? -1]?.name ?? "unknown"}` : net.byId.has(p) ? `${placeAt(net, p).name} station` : null; };
  const told = riders.all.filter((r) => placeName(r.place)).length, notes = troubles + told;
  const switchView = () => { const f = !flat; setFlat(f); order({ do: "flat", flat: f }); localStorage.setItem("leaveby.view", f ? "2d" : "3d"); };
  const train = view.kind === "train" ? snap?.trains.find((x) => `${x.line}-${x.run}` === view.id) : undefined, station = stationId ? net.stations[net.byId.get(stationId)!] : null;

  return (
    <View style={s.app}>
      <TrainMap ref={map} start={{ flat, calm, padding }} onNews={onNews} />
      {!ready && <View style={s.wait} pointerEvents="none"><ActivityIndicator color={INK} /><Text style={s.waitText}>Drawing the map…</Text></View>}
      {!picture && <View style={s.wait} pointerEvents="none"><Text style={s.waitText}>The map can&apos;t be shown on this phone right now. Everything else still works.</Text></View>}

      <View style={[s.top, { top: safe.top + 6 }]} pointerEvents="box-none">
        <Text accessibilityRole="header" style={s.name} maxFontSizeMultiplier={1.3}>Leaveby</Text>
        {snap && <Pressable accessibilityRole="button" hitSlop={8} style={[s.pill, !live || paused ? s.amber : null]} onPress={() => setView(view.kind === "about" ? { kind: "none" } : { kind: "about" })}>
          {live && !paused && <View style={s.dot} />}<Text style={s.pillText} maxFontSizeMultiplier={1.3}>{live ? (paused ? "Not updating" : snap.stale ? "Live, catching up" : "Live") : "Sample trains, not live"}</Text>
        </Pressable>}
        {notes > 0 && <Pressable accessibilityRole="button" hitSlop={8} style={[s.pill, s.amber]} onPress={() => (view.kind === "alerts" ? close() : openAlerts())}><Text style={s.pillText} maxFontSizeMultiplier={1.3}>{notes} {notes === 1 ? "alert" : "alerts"}</Text></Pressable>}
      </View>

      <View style={[s.tools, { top: safe.top + 50 }, height - sheet - safe.top - 50 < 4 * 52 + 36 && { width: 96, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end" }]} pointerEvents="box-none">
        <Tool label="Find a station" onPress={() => find()}><Icon name="search" /></Tool>
        <Tool label="Home" onPress={goHome}><Icon name="home" /></Tool>
        <Tool label="Safety help" onPress={openSafety}><Icon name="safety" /></Tool>
        <Tool label={flat ? "Switch to the 3D map" : "Switch to the 2D map"} onPress={switchView}><Text style={s.word} maxFontSizeMultiplier={1.2}>{flat ? "3D" : "2D"}</Text></Tool>
      </View>

      {!!note && <View style={[s.note, { top: safe.top + 50 }]} pointerEvents="none" accessibilityLiveRegion="polite"><Text style={s.noteText}>{note}</Text></View>}

      <View style={[s.dock, { backgroundColor: view.kind === "map" ? "transparent" : view.kind === "none" || view.kind === "home" ? INK : PAPER, bottom: keys, maxHeight: keys ? height - keys - safe.top - 8 : height * 0.62 }]} onLayout={(e) => { if (!keys) setSheet(e.nativeEvent.layout.height); }}>
        <ScrollView key={view.kind} keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ paddingBottom: keys ? 8 : Math.max(0, safe.bottom - 12), gap: 8 }}>
          {view.kind === "safety" && <Safety where={place()} riders={riders} onClose={openSafety} />}
          {view.kind === "about" && <About live={live} onAlerts={openAlerts} onClose={close} />}
          {view.kind === "alerts" && <AllReports list={riders.all} now={now} name={placeName} onOpen={(p) => setView(net.byId.has(p) ? { kind: "station", id: p } : { kind: "train", id: p })} />}
          {spots.map((x) => <Reports key={x.place} list={riders.all.filter((r) => r.place === x.place)} where={x.where} there={x.there} now={now} riders={riders} onSafety={openSafety} />)}
          {view.kind === "alerts" && <AlertsPanel data={notices.data} failed={notices.failed} live={live} onClose={close} />}
          {view.kind === "find" && <FindPanel net={net} near={near} problem={nearLost} auto={!view.near} onNear={nearMe} onClose={close} onStation={(id) => setView({ kind: "station", id })}
            onPick={(id) => { if (net.byId.has(id)) setView({ kind: "station", id }); else { setNearLost(""); setNear({ spot: placeAt(net, id), address: id }); } }}
            onGo={near && near !== "looking" && near.address ? () => setView({ kind: "plan", to: near.address! }) : null} />}
          {station && <StationBoard station={station} feed={boards.at(station.id)} now={now} onClose={close} onRide={ride} busy={usuallyBusy(station.id, now, net.holidays)} holidays={net.holidays}
            alerts={stationAlerts(station, alerts)} onAlerts={openAlerts} onGo={() => setView({ kind: "plan", to: station.id })} onUpdate={boards.refresh} />}
          {train && <TrainCard train={train} stops={nextStops(net, train, now)} now={now} front={flat ? null : !!(view.kind === "train" && view.front)} onFront={() => setView((v) => (v.kind === "train" ? { ...v, front: !v.front } : v))} onClose={close} onStation={(id) => setView({ kind: "station", id })} onSafety={openSafety} />}
          {view.kind === "map" && <Pressable accessibilityRole="button" style={s.back} onPress={close}><Text style={s.backText}>Back to my trip</Text></Pressable>}
          {view.kind === "walk" && parts.length > 0 && <WalkPanel parts={parts} onShow={(w) => show(w.line)} onClose={close} />}
          {view.kind === "plan" && <GoForm key={t.lost ?? view.to ?? ""} net={net} going={going} aim={view.to ?? null} places={places} problem={t.lost} onGo={t.go} onCancel={() => { if (t.lost) t.go(null); else close(); }}
            onForget={() => { const none = { home: null, work: null }; setPlaces(none); savePlaces(none); }} />}
          {view.kind === "home" && <StartCard net={net} places={places} trip={to ? placeAt(net, to).name : null} onBack={close} onPlan={() => setView({ kind: "plan" })} onNear={() => find(true)} onPick={(id) => t.go({ to: id, from: "here" })} />}
          {view.kind === "none" && (going && to && trip && short ? (
            <TripGo net={net} now={now} trip={trip} to={placeAt(net, to).name} feed={t.boardNow ? t.arrivals.at(t.boardNow) : null} arriving={t.offNow ? t.arrivals.at(t.offNow) : null} foot={foot} at={fix} trains={paused ? null : snap}
              eyes={flat ? null : eyes} onEyes={() => setEyes(!eyes)} onTrip={t.setTrip} onDone={arrived} onDetails={() => setLong(true)} onStop={() => t.setTrip(null)} />
          ) : going && to && trip ? (
            <TripSteps net={net} now={now} trip={trip} to={placeAt(net, to).name} feed={t.boardNow ? t.arrivals.at(t.boardNow) : null} before={trip.walk === null ? null : route} after={lastWalk} alerts={t.mineAlerts.trouble} sooner={t.sooner}
              onShort={() => setLong(false)} onStep={(step) => t.setTrip({ ...trip, step, aboard: null })} onStop={() => t.setTrip(null)} onDone={arrived} onRide={ride} onWalk={() => setView({ kind: "walk" })} onShow={() => setView({ kind: "map" })} onAlerts={openAlerts} onUpdate={refresh} />
          ) : going && to ? (
            <CommuteSign net={net} now={now} from={t.beside ? null : from} to={to} walk={plan?.start.walk ?? t.options[0]?.walk ?? null} off={plan && exit ? { station: exit.station, walk: exit.walk, door: doorAt(plan) } : null} places={places}
              result={result?.kind === "none" && t.old && !t.lostTimes ? null : result} asOf={t.asOf} old={t.old ? t.lists.find((f) => f.data && f.old)!.failed ?? "waiting" : null} lost={t.lostTimes}
              problem={t.here && !t.spot ? "Finding your nearest station…" : t.waiting && !t.beside ? "Finding the way there…" : null} alerts={t.mineAlerts} around={t.around} checked={notices.data ? "yes" : notices.failed ? "failed" : "waiting"}
              onAlerts={openAlerts} onWalk={parts.length ? () => setView({ kind: "walk" }) : null} other={t.other && !t.beside ? t.other : null} route={drawn?.route ?? null} walks={feet} onStart={() => { setLong(false); t.start(); }} onShow={() => setView({ kind: "map" })} onUpdate={refresh}
              onSwitch={t.switchPlan} onFlip={t.flip} onEdit={() => setView({ kind: "plan" })} onEnd={() => t.go(null)} onRide={ride} onSave={(as) => { const p = { ...places, [as]: to }; setPlaces(p); savePlaces(p); }} />
          ) : <StartCard net={net} places={places} onPlan={() => setView({ kind: "plan" })} onNear={() => find(true)} onPick={(id) => t.go({ to: id, from: "here" })} />)}
        </ScrollView>
      </View>
    </View>
  );
}

function Tool({ label, onPress, children }: { label: string; onPress(): void; children: React.ReactNode }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.tool, pressed && { backgroundColor: "#b3ddf2" }]} onPress={onPress}>{children}</Pressable>;
}

const s = StyleSheet.create({
  app: { flex: 1, backgroundColor: "#e6eaea" },
  top: { position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 10 },
  name: { fontFamily: "BigShoulders_800ExtraBold", fontSize: 30, lineHeight: 34, color: INK },
  pill: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8, backgroundColor: PAPER },
  amber: { backgroundColor: "#ffc53d" }, pillText: { fontFamily: "InstrumentSans_600SemiBold", fontSize: 13, color: INK }, dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#12803c" },
  tools: { position: "absolute", right: 16, gap: 8 }, tool: { width: 44, height: 44, borderRadius: 11, backgroundColor: PAPER, alignItems: "center", justifyContent: "center" }, word: { fontFamily: "InstrumentSans_700Bold", fontSize: 14, color: INK },
  note: { position: "absolute", left: 16, right: 76, backgroundColor: INK, borderRadius: 10, padding: 12 }, noteText: { color: "#fff", fontFamily: "InstrumentSans_600SemiBold", fontSize: 14 },
  wait: { position: "absolute", left: 40, right: 40, top: "32%", alignItems: "center", gap: 10 }, waitText: { fontFamily: "InstrumentSans_600SemiBold", color: "#4b5e67", fontSize: 15, textAlign: "center" },
  dock: { position: "absolute", left: 0, right: 0, borderTopLeftRadius: 14, borderTopRightRadius: 14, overflow: "hidden" },
  back: { marginHorizontal: 16, minHeight: 48, borderRadius: 10, backgroundColor: INK, alignItems: "center", justifyContent: "center" }, backText: { color: "#fff", fontFamily: "InstrumentSans_600SemiBold", fontSize: 16 },
});
