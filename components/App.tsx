"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usuallyBusy } from "@/lib/busy";
import { chicago } from "@/lib/chicago";
import type { TransitMap, Padding } from "@/lib/map/transit-map";
import { decodeNetwork, type Network } from "@/lib/network";
import { answer, findRoutes } from "@/lib/plan";
import { loadTrip, saveTrip, type Trip } from "@/lib/trip";
import { dodged, stationAlerts, toAvoid, tripAlerts } from "@/lib/alerts";
import type { AlertList, Snapshot, StationArrivals } from "@/lib/types";
import { AlertsPanel } from "./Alerts";
import { StationBoard, TrainCard } from "./Boards";
import CommuteSign from "./CommuteSign";
import StationPicker from "./StationPicker";
import TripForm from "./TripForm";
import { Icon } from "./bits";

/** Tap for an eighth of a turn, hold to keep turning. */
function TurnButton({ way, map }: { way: -1 | 1; map: React.RefObject<TransitMap | null> }) {
  const timer = useRef(0), held = useRef(false);
  const stop = () => { clearTimeout(timer.current); map.current?.turnHold(0); };
  return (
    <button aria-label={way < 0 ? "Turn left" : "Turn right"} onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); held.current = false; timer.current = window.setTimeout(() => { held.current = true; map.current?.turnHold(way); }, 220); }}
      onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onClick={() => { if (!held.current) map.current?.turnBy(way); held.current = false; }}>
      <Icon name={way < 0 ? "left" : "right"} />
    </button>
  );
}

type View = { kind: "none" } | { kind: "edit" } | { kind: "find" } | { kind: "about" } | { kind: "alerts" } | { kind: "station"; id: string } | { kind: "train"; id: string };
const POLL = 20e3;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url), body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? "Something went wrong.");
  return body as T;
}

/** Calls `fn` now and then every `every` ms while the page is visible. */
function usePoll(fn: (() => void) | null, every = POLL) {
  useEffect(() => {
    if (!fn) return;
    fn();
    let t = setInterval(fn, every);
    const vis = () => { clearInterval(t); if (!document.hidden) { fn(); t = setInterval(fn, every); } };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [fn, every]);
}

/** Next trains at one station, kept fresh. */
function useArrivals(station: string | null) {
  const [state, set] = useState<{ station: string | null; data: StationArrivals | null; problem: string | null }>({ station: null, data: null, problem: null });
  const load = useMemo(() => (station ? () => {
    getJson<StationArrivals>(`/api/arrivals?station=${station}`).then(
      (data) => set({ station, data, problem: null }),
      (e: Error) => set((s) => (s.station === station && s.data ? s : { station, data: null, problem: navigator.onLine ? e.message : "You're offline. Times will come back with your connection." })),
    );
  } : null), [station]);
  usePoll(load);
  return state.station === station ? state : { data: null, problem: null };
}

export default function App() {
  const mapEl = useRef<HTMLDivElement>(null), dock = useRef<HTMLDivElement>(null), map = useRef<TransitMap | null>(null);
  const [net, setNet] = useState<Network | null>(null), [snap, setSnap] = useState<Snapshot | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null), [flip, setFlip] = useState(false), [view, setView] = useState<View>({ kind: "none" });
  const [ready, setReady] = useState(false), [flat, setFlat] = useState(false), [noMap, setNoMap] = useState(false), [note, setNote] = useState("");
  const [now, setNow] = useState(0);
  const latest = useRef<{ snap: Snapshot | null; view: View; from: string | null }>({ snap, view, from: null });

  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    let on = true;
    getJson<Parameters<typeof decodeNetwork>[0]>("/network.json").then((raw) => {
      if (!on) return;
      const n = decodeNetwork(raw);
      setTrip(loadTrip((id) => n.byId.has(id))); setNet(n);
    }, () => on && setNote("The map data didn't load. Check your connection and reload."));
    return () => { on = false; };
  }, []);

  const padding = useCallback((): Padding => {
    const r = dock.current?.getBoundingClientRect();
    return innerWidth < 720 ? { left: 0, right: 0, top: 50, bottom: Math.min(innerHeight * 0.55, r ? innerHeight - r.top : 220) } : { left: 390, right: 0, top: 0, bottom: 0 };
  }, []);

  useEffect(() => {
    if (!net || !mapEl.current) return;
    let gone = false, made: TransitMap | null = null;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const params = new URLSearchParams(location.search), memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
    let saved: string | null = null; try { saved = localStorage.getItem("leaveby.view"); } catch { /* fine */ }
    const weak = memory <= 2 || (navigator.hardwareConcurrency || 8) <= 2;
    const startFlat = params.get("view") === "2d" || (params.get("view") !== "3d" && (saved ? saved === "2d" : weak));
    setFlat(startFlat);
    import("@/lib/map/transit-map").then(({ TransitMap }) => {
      if (gone || !mapEl.current) return;
      try {
        made = new TransitMap(mapEl.current, net, {
          onTrain: (id) => setView({ kind: "train", id }),
          onStation: (id) => setView({ kind: "station", id }),
          onEmpty: () => { if (latest.current.view.kind === "station") setView({ kind: "none" }); },
          onReady: () => setReady(true),
          onLost: () => { setView({ kind: "none" }); setNote("That train finished its run."); },
          onSlow: () => { made?.setFlat(true); setFlat(true); setNote("Switched to the lighter 2D map to keep things smooth."); },
        }, { flat: startFlat, calm, home: latest.current.from, padding: padding() });
        map.current = made;
        if (latest.current.snap) made.setSnapshot(latest.current.snap);
        if (params.has("perf")) (window as unknown as { leaveby: TransitMap }).leaveby = made;
      } catch (e) { console.warn("[map]", e); setNoMap(true); }
    }).catch(() => setNoMap(true));
    return () => { gone = true; made?.destroy(); map.current = null; };
  }, [net, padding]);

  const loadTrains = useMemo(() => () => {
    getJson<Snapshot>("/api/trains").then((s) => { setSnap(s); map.current?.setSnapshot(s); setNote((n) => (n.startsWith("Train positions") ? "" : n)); },
      () => setNote("Train positions aren't updating right now. Trying again shortly."));
  }, []);
  usePoll(loadTrains);

  const [notices, setNotices] = useState<{ data: AlertList | null; failed: boolean }>({ data: null, failed: false });
  const loadAlerts = useMemo(() => () => { getJson<AlertList>("/api/alerts").then((data) => setNotices({ data, failed: false }), () => setNotices({ data: null, failed: true })); }, []);
  usePoll(loadAlerts, 60e3);
  const alerts = useMemo(() => notices.data?.alerts ?? [], [notices]), troubles = alerts.filter((a) => a.kind === "trouble").length;

  // ---------- commute ----------
  const toWork = (now ? chicago(now).hour < 12 : true) !== flip;
  const from = trip && (toWork ? trip.home : trip.work), to = trip && (toWork ? trip.work : trip.home);
  latest.current = { snap, view, from };
  const quarter = Math.floor(now / 900e3);
  const usual = useMemo(() => (net && from && to && quarter ? findRoutes(net, net.byId.get(from)!, net.byId.get(to)!, quarter * 900e3) : []), [net, from, to, quarter]);
  const avoid = useMemo(() => (net ? toAvoid(net, alerts) : null), [net, alerts]);
  const routes = useMemo(() => (net && from && to && quarter && avoid && (avoid.lines.size || avoid.closed.size)
    ? findRoutes(net, net.byId.get(from)!, net.byId.get(to)!, quarter * 900e3, avoid) : usual), [net, from, to, quarter, avoid, usual]);
  const mine = useArrivals(from);
  const ask = (r: typeof routes) => (net && mine.data && now ? answer(net, r, mine.data.arrivals, toWork ? trip!.homeWalk : trip!.workWalk, now) : null);
  const result = ask(routes), before = routes === usual ? null : ask(usual);
  const around = net && avoid && result?.kind === "go" && before?.kind === "go" ? dodged(net, before.option.route, result.option.route, alerts, avoid) : [];
  // With no train to catch, the best route still says which lines to look up.
  const ridden = result?.kind === "go" ? result.option.route : routes[0];
  const mineAlerts = net && ridden ? tripAlerts(net, ridden, alerts) : { trouble: [], elevators: [] };
  const openAlerts = () => setView({ kind: "alerts" });

  // ---------- keep the map in step with the panel ----------
  const stationId = view.kind === "station" ? view.id : null, rideId = view.kind === "train" ? view.id : null;
  const board = useArrivals(stationId);
  useEffect(() => { map.current?.ride(rideId); }, [rideId, ready]);
  useEffect(() => { map.current?.mark(trip ? [trip.home, trip.work] : [], stationId); }, [trip, stationId, ready]);
  useEffect(() => { if (stationId) map.current?.toStation(stationId); }, [stationId]);
  useEffect(() => {
    if (!dock.current || !ready) return;
    let t = 0; const fit = () => { clearTimeout(t); t = window.setTimeout(() => { const p = padding(); map.current?.setPadding(p); mapEl.current?.style.setProperty("--sheet", `${dock.current?.offsetHeight ?? 240}px`); }, 120); };
    const ro = new ResizeObserver(fit); ro.observe(dock.current); addEventListener("resize", fit);
    return () => { ro.disconnect(); removeEventListener("resize", fit); clearTimeout(t); };
  }, [ready, padding]);
  useEffect(() => { if (!note || note.startsWith("Train positions") || note.startsWith("The map data")) return; const t = setTimeout(() => setNote(""), 6000); return () => clearTimeout(t); }, [note]);
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setView({ kind: "none" }); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, []);

  const ride = (id: string) => {
    if (snap?.trains.some((t) => `${t.line}-${t.run}` === id)) setView({ kind: "train", id });
    else setNote("That train hasn't started its run yet, so it isn't on the map.");
  };
  const close = () => setView({ kind: "none" });
  const train = view.kind === "train" ? snap?.trains.find((t) => `${t.line}-${t.run}` === view.id) : undefined;
  const switchView = () => { const f = !flat; setFlat(f); map.current?.setFlat(f); try { localStorage.setItem("leaveby.view", f ? "2d" : "3d"); } catch { /* fine */ } };
  const live = snap?.mode === "live";

  return (
    <main className={`app view-${view.kind}`}>
      <div ref={mapEl} className="map" role="region" aria-label="Map of 'L' trains. Use Find a station for the same information as a list." />
      {noMap && <p className="no-map">This browser can&apos;t draw the 3D map. Your trip and station times below still work.</p>}

      <div className="top">
        <h1>Leaveby</h1>
        {snap && (
          <button className={`source ${live ? "live" : "sample"}`} aria-expanded={view.kind === "about"} onClick={() => setView(view.kind === "about" ? { kind: "none" } : { kind: "about" })}>
            {live ? (snap.stale ? "Live, catching up" : "Live") : "Sample trains, not live"}
          </button>
        )}
        {troubles > 0 && (
          <button className="source warn" aria-expanded={view.kind === "alerts"} onClick={() => setView(view.kind === "alerts" ? { kind: "none" } : { kind: "alerts" })}>
            {troubles} {troubles === 1 ? "alert" : "alerts"}
          </button>
        )}
      </div>

      <div className="tools">
        <button onClick={() => setView({ kind: "find" })} aria-label="Find a station"><Icon name="search" /></button>
        <button onClick={() => { close(); map.current?.toHome(from ?? null); }} aria-label={trip ? "Back to my station" : "Back to the Loop"}><Icon name="home" /></button>
        <button onClick={switchView} aria-label={flat ? "Switch to the 3D map" : "Switch to the 2D map"} className="word">{flat ? "3D" : "2D"}</button>
        <span className="turn">
          <TurnButton way={-1} map={map} /><TurnButton way={1} map={map} />
        </span>
        <span className="zoom">
          <button onClick={() => map.current?.zoomBy(0.8)} aria-label="Zoom in"><Icon name="plus" /></button>
          <button onClick={() => map.current?.zoomBy(-0.8)} aria-label="Zoom out"><Icon name="minus" /></button>
        </span>
      </div>

      <div className="dock" ref={dock}>
        {view.kind === "about" && (
          <section className="panel about">
            <div className="panel-head"><h2>{live ? "Live trains" : "Sample trains"}</h2><button className="round" aria-label="Close" onClick={close}><Icon name="close" /></button></div>
            {live
              ? <p>Positions and times come from CTA Train Tracker about every 20 seconds. Trains are located by track sensors, not GPS, so expect them to be a block or two out.</p>
              : <p>These trains follow CTA&apos;s printed timetable, with a few late and missing ones made up to show the warnings. <b>Don&apos;t plan a real trip with them.</b></p>}
            {live && <button className="link" onClick={openAlerts}>See CTA service alerts</button>}
            <p className="fine">Data provided by Chicago Transit Authority. Independent project, not affiliated with or endorsed by CTA.</p>
          </section>
        )}
        {view.kind === "alerts" && <AlertsPanel data={notices.data} failed={notices.failed} live={live} onClose={close} />}
        {net && view.kind === "find" && (
          <section className="panel find">
            <div className="panel-head"><h2>Find a station</h2><button className="round" aria-label="Close" onClick={close}><Icon name="close" /></button></div>
            <StationPicker net={net} label="Station name or line" value={null} autoFocus onPick={(id) => setView({ kind: "station", id })} />
          </section>
        )}
        {net && view.kind === "station" && (
          <StationBoard station={net.stations[net.byId.get(view.id)!]} data={board.data} problem={board.problem} now={now} onClose={close} onRide={ride}
            busy={now ? usuallyBusy(view.id, now, net.holidays) : null} alerts={stationAlerts(net.stations[net.byId.get(view.id)!], alerts)} onAlerts={openAlerts} />
        )}
        {net && view.kind === "train" && train && (
          <TrainCard train={train} next={net.stations[net.byId.get(train.nextStation) ?? -1]} now={now}
            onClose={close} onStation={(id) => setView({ kind: "station", id })} />
        )}
        {net && view.kind === "edit" && (
          <TripForm net={net} trip={trip} onCancel={close} onRemove={() => { saveTrip(null); setTrip(null); close(); }}
            onSave={(t) => { saveTrip(t); setTrip(t); setFlip(false); close(); map.current?.toHome(chicago(Date.now()).hour < 12 ? t.home : t.work); }} />
        )}
        {view.kind !== "edit" && (trip && net && from && to ? (
          <CommuteSign net={net} from={from} to={to} going={toWork ? "work" : "home"} result={result} problem={mine.problem}
            alerts={mineAlerts} around={around} checked={notices.data ? "yes" : notices.failed ? "failed" : "waiting"} onAlerts={openAlerts}
            onFlip={() => { setFlip(!flip); map.current?.toHome(to); }} onEdit={() => setView({ kind: "edit" })} onRide={ride} />
        ) : (
          <section className="sign start" aria-label="Set up your commute">
            <p className="leave">When should <br />you leave?</p>
            <p>Save your trip once. Then open this and see how many minutes you have.</p>
            <button className="primary" disabled={!net} onClick={() => setView({ kind: "edit" })}>Set up my trip</button>
          </section>
        ))}
      </div>
      <p className="note" role="status">{note}</p>
    </main>
  );
}
