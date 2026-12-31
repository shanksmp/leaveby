"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usuallyBusy } from "@/lib/busy";
import { chicago } from "@/lib/chicago";
import type { TransitMap, Padding } from "@/lib/map/transit-map";
import { decodeNetwork, type Network } from "@/lib/network";
import { answer, findRoutes, via, type Answer, type Route } from "@/lib/plan";
import { blind, Lost, missed, NOTHING, OLD, received, usable, type Feed } from "@/lib/fresh";
import {
  better,
  choose,
  CLOSE,
  doorAt,
  placeAt,
  planKey,
  spotAt,
  starts,
  walkTo,
  type Spot,
  type Start,
} from "@/lib/start";
import { LINES } from "@/lib/lines";
import { readAddress } from "@/lib/address";
import { walks, type Walk } from "@/lib/walk";
import { likely, loadGoing, loadPlaces, saveGoing, savePlaces, type Going, type Places } from "@/lib/trip";
import {
  boardAt,
  calledAt,
  loadTrip,
  pathOf,
  pieces,
  routeKey,
  saveTrip,
  steps,
  usedAt,
  type Trip,
} from "@/lib/journey";
import { dodged, stationAlerts, toAvoid, tripAlerts } from "@/lib/alerts";
import type { AlertList, Snapshot, StationArrivals } from "@/lib/types";
import { AlertsPanel } from "./Alerts";
import { StationBoard, TrainCard } from "./Boards";
import CommuteSign from "./CommuteSign";
import TripSteps from "./TripSteps";
import WalkPanel from "./WalkPanel";
import Closest from "./Closest";
import PlainMap, { type PlainHandle } from "./PlainMap";
import StationPicker from "./StationPicker";
import GoForm, { Shortcuts } from "./GoForm";
import { Icon } from "./bits";

type View =
  | { kind: "none" }
  | { kind: "plan"; /** Where to, when a place or station was picked first. */ to?: string }
  | { kind: "find"; /** Straight to the closest stations. */ near?: boolean }
  | { kind: "about" }
  | { kind: "alerts" }
  | { kind: "walk" }
  | /** Phones: the map with the panel out of the way. */ { kind: "map" }
  | { kind: "station"; id: string }
  | { kind: "train"; id: string };
const POLL = 20e3;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(12e3) }).catch(() => {
    throw new Lost(navigator.onLine ? "leaveby" : "offline");
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Lost(res.status === 503 && body?.error ? "cta" : "leaveby"); // our server answers 503 when CTA doesn't
  return body as T;
}

/** Calls `fn` now and then every `every` ms while the page is visible, and at once when the connection changes or the phone wakes. */
function usePoll(fn: (() => void) | null, every = POLL) {
  useEffect(() => {
    if (!fn) return;
    let last = 0;
    const go = () => {
      last = Date.now();
      fn();
    };
    const due = () => {
      if (!document.hidden && Date.now() - last >= every) go();
    };
    go();
    // Phones stop a page's timers while it sleeps and don't always say when it wakes, so look at the clock rather than trust one long timer.
    const t = setInterval(due, 1000);
    const back = () => {
      if (!document.hidden && Date.now() - last > 2000) go();
    };
    const wake = ["focus", "pageshow"];
    const line = ["online", "offline"];
    for (const e of ["visibilitychange", "resume"]) document.addEventListener(e, back);
    wake.forEach((e) => addEventListener(e, back));
    line.forEach((e) => addEventListener(e, go));
    return () => {
      clearInterval(t);
      for (const e of ["visibilitychange", "resume"]) document.removeEventListener(e, back);
      wake.forEach((e) => removeEventListener(e, back));
      line.forEach((e) => removeEventListener(e, go));
    };
  }, [fn, every]);
}

/** Next trains at some stations, kept fresh. Each one remembers when it last updated and whether the latest try failed. */
function useFeeds(ids: string[], now: number) {
  const key = [...new Set(ids)].join();
  const [feeds, setFeeds] = useState<Record<string, Feed>>({});
  const stations = useMemo(() => (key ? key.split(",") : []), [key]);

  const refresh = useCallback(async () => {
    async function loadStation(id: string) {
      let data: StationArrivals;
      try {
        data = await getJson<StationArrivals>(`/api/arrivals?station=${id}`);
      } catch (error) {
        const reason = error instanceof Lost ? error.why : "leaveby";
        setFeeds((current) => ({
          ...current,
          [id]: missed(current[id] ?? NOTHING, reason),
        }));
        return false;
      }

      setFeeds((current) => ({
        ...current,
        [id]: received(current[id] ?? NOTHING, data, Date.now()),
      }));
      return true;
    }

    const results = await Promise.all(stations.map(loadStation));
    return results.every(Boolean);
  }, [stations]);

  usePoll(stations.length ? refresh : null);

  const at = (id: string) => usable(feeds[id] ?? NOTHING, now);
  // A failed station counts as settled so the planner can use the other replies.
  const loaded = stations.every((id) => {
    const feed = at(id);
    return !!feed.data || !!feed.failed;
  });

  return { at, refresh, loaded };
}

/** Asks the browser where we are. The answer stays in this page. */
const locate = () =>
  new Promise<Spot>((ok, no) => {
    if (!navigator.geolocation)
      return no(new Error("This browser can't share your location. Pick your start station instead."));
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) =>
        c.accuracy > 1500
          ? no(
              new Error(
                "Your location is too rough to find your nearest station. Pick your start station instead.",
              ),
            )
          : ok(spotAt(c.longitude, c.latitude)),
      (e) =>
        no(
          new Error(
            e.code === 1
              ? "Location is turned off for this site. Pick your start station instead."
              : "Couldn't find where you are. Pick your start station instead.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 12e3, maximumAge: 5e3 },
    );
  });

export default function App() {
  const mapEl = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const map = useRef<TransitMap | null>(null);
  const [net, setNet] = useState<Network | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [places, setPlaces] = useState<Places>({ home: null, work: null });
  const [going, setGoing] = useState<Going | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "none" });
  const [ready, setReady] = useState(false);
  const [flat, setFlat] = useState(false);
  const [noMap, setNoMap] = useState(false);
  const [note, setNote] = useState("");
  /** Whose closest stations to show: where you are (no address), or an address. */
  const [near, setNear] = useState<{ spot: Spot; address: string | null } | "looking" | null>(null);
  const [nearLost, setNearLost] = useState("");
  const plain = useRef<PlainHandle>(null);
  /** The trip you've set off on, once you tap Start. */
  const [trip, setTripState] = useState<Trip | null>(null);
  const setTrip = useCallback((t: Trip | null) => {
    setTripState(t);
    saveTrip(t);
  }, []);
  const [now, setNow] = useState(0);
  const [snapAt, setSnapAt] = useState(0);
  const latest = useRef<{
    snap: Snapshot | null;
    view: View;
    from: string | null;
    going: Going | null;
    spot: Spot | null;
    trip: Trip | null;
  }>({ snap, view, from: null, going, spot, trip });

  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    let on = true; // browsers keep this file for a day: raise the number whenever its shape changes
    getJson<Parameters<typeof decodeNetwork>[0]>("/network.json?v=2").then(
      (raw) => {
        if (!on) return;
        const n = decodeNetwork(raw);
        const valid = (id: string) => n.byId.has(id) || readAddress(id) !== null;
        const p = loadPlaces(valid);
        const g = loadGoing(valid);
        setPlaces(p);
        setGoing(g);
        setNet(n);
        if (g) setTripState(loadTrip(n, Date.now()));
        // Never ask for a location out of the blue. If it was allowed before, open straight on the likely trip.
        if (!g && p.home && p.work)
          navigator.permissions
            ?.query({ name: "geolocation" })
            .then((s) => (s.state === "granted" ? locate() : null))
            .then((at) => {
              const to =
                at && on && !latest.current.going && latest.current.view.kind === "none"
                  ? likely(n, p, at, Date.now())
                  : null;
              if (to) {
                seen.current = Date.now();
                setSpot(at);
                setGoing({ to, from: "here" });
              }
            })
            .catch(() => {});
      },
      () => on && setNote("The map data didn't load. Check your connection and reload."),
    );
    return () => {
      on = false;
    };
  }, []);

  const padding = useCallback((): Padding => {
    const r = dock.current?.getBoundingClientRect();
    return innerWidth < 720
      ? { left: 0, right: 0, top: 50, bottom: Math.min(innerHeight * 0.55, r ? innerHeight - r.top : 220) }
      : { left: 390, right: 0, top: 0, bottom: 0 };
  }, []);

  useEffect(() => {
    if (!net || !mapEl.current) return;
    let gone = false,
      made: TransitMap | null = null;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const params = new URLSearchParams(location.search);
    const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("leaveby.view");
    } catch {
      /* fine */
    }
    const weak = memory <= 2 || (navigator.hardwareConcurrency || 8) <= 2;
    const startFlat =
      params.get("view") === "2d" || (params.get("view") !== "3d" && (saved ? saved === "2d" : weak));
    setFlat(startFlat);
    import("@/lib/map/transit-map")
      .then(({ TransitMap }) => {
        if (gone || !mapEl.current) return;
        try {
          made = new TransitMap(
            mapEl.current,
            net,
            {
              onTrain: (id) => setView({ kind: "train", id }),
              onStation: (id) => setView({ kind: "station", id }),
              onEmpty: () => {
                if (latest.current.view.kind === "station") setView({ kind: "none" });
              },
              onReady: () => setReady(true),
              onPicture: (ok) => setNoMap(!ok),
              onLost: () => {
                setView({ kind: "none" });
                setNote("That train finished its run.");
              },
              onSlow: () => {
                made?.setFlat(true);
                setFlat(true);
                setNote("Switched to the lighter 2D map to keep things smooth.");
              },
            },
            { flat: startFlat, calm, home: latest.current.from, padding: padding() },
          );
          map.current = made;
          if (latest.current.snap) made.setSnapshot(latest.current.snap);
          if (params.has("perf")) (window as unknown as { leaveby: TransitMap }).leaveby = made;
        } catch (e) {
          console.warn("[map]", e);
          setNoMap(true);
        }
      })
      .catch(() => setNoMap(true));
    return () => {
      gone = true;
      made?.destroy();
      map.current = null;
    };
  }, [net, padding]);

  const loadTrains = useMemo(
    () => () =>
      getJson<Snapshot>("/api/trains").then(
        (s) => {
          setSnap(s);
          setSnapAt(Date.now());
          map.current?.setSnapshot(s);
          setNote((n) => (n.startsWith("Train positions") ? "" : n));
          return true;
        },
        () => {
          setNote("Train positions aren't updating right now. Trying again shortly.");
          return false;
        },
      ),
    [],
  );
  usePoll(loadTrains);
  const paused = snapAt > 0 && now - snapAt >= OLD; // the map has stopped hearing from us

  const [notices, setNotices] = useState<{ data: AlertList | null; failed: boolean }>({
    data: null,
    failed: false,
  });
  const loadAlerts = useMemo(
    () => () => {
      getJson<AlertList>("/api/alerts").then(
        (data) => setNotices({ data, failed: false }),
        () => setNotices({ data: null, failed: true }),
      );
    },
    [],
  );
  usePoll(loadAlerts, 60e3);
  const alerts = useMemo(() => notices.data?.alerts ?? [], [notices]);
  const troubles = alerts.filter((a) => a.kind === "trouble").length;

  // ---------- the trip ----------
  const to = going?.to ?? null;
  const here = going?.from === "here";
  const go = useCallback(
    (g: Going | null) => {
      setGoing(g);
      saveGoing(g);
      setTrip(null);
      setSpot(null);
      setLost(null);
      setView({ kind: "none" });
    },
    [setTrip],
  );
  const seen = useRef(0);
  // Where you are is looked up when a trip needs it, then once a minute as you move.
  const find = useMemo(
    () =>
      here && net
        ? () => {
            locate().then(
              (at) => {
                seen.current = Date.now();
                setSpot(at);
              },
              (e: Error) => {
                // One missed fix doesn't matter, but an old position would give a wrong answer.
                if (latest.current.trip || (latest.current.spot && Date.now() - seen.current < 180e3)) return; // on the way, tunnels are normal
                setSpot(null);
                setLost(e.message);
                setView({ kind: "plan" });
              },
            );
          }
        : null,
    [here, net, going],
  ); // every new trip looks again, even when the last one also started from here
  usePoll(find, 60e3);
  const originId = going?.from ?? null;
  // The plan on screen, for this trip only.
  const kept = useRef<{ going: Going | null; key: string | null; via: string[] }>({
    going: null,
    key: null,
    via: [],
  });
  const [, redraw] = useState(0);
  if (kept.current.going !== going) kept.current = { going, key: null, via: [] };
  // Either end can be a station or an address. An address, like where you are, has stations around it to choose from.
  const origin = useMemo(
    (): Spot | null =>
      here ? spot : originId && net && !net.byId.has(originId) ? placeAt(net, originId) : null,
    [here, spot, originId, net],
  );
  const target = useMemo(() => (net && to && !net.byId.has(to) ? placeAt(net, to) : null), [net, to]);
  const nearby = useMemo(
    (): Start[] =>
      !net || !to || !originId
        ? []
        : net.byId.has(originId)
          ? [{ station: originId, walk: null }]
          : origin
            ? starts(net, origin, to, trip?.start ?? kept.current.key?.split(">")[0])
            : [],
    [net, to, originId, origin, going, trip?.start],
  );
  const destinationStations = useMemo(
    (): Start[] | null => (net && target ? starts(net, target, null) : null),
    [net, target],
  );
  // The real way on foot, along streets and bridges. If the street map won't load, the straight-line guess stands in.
  const [foot, setFoot] = useState<{
    going: Going;
    ways: Record<string, Walk>;
    last: Record<string, Walk>;
  } | null>(null);
  useEffect(() => {
    if (!net || !going || (!origin && !target) || (going.from === "here" && !origin)) return;
    let on = true;
    const at = (s: { station: string }) => placeAt(net, s.station);
    const wanted = origin
      ? [...nearby.map(at), ...(walkTo(net, origin, going.to) <= CLOSE + 5 ? [placeAt(net, going.to)] : [])]
      : [];
    Promise.all([
      origin ? walks(origin, wanted) : {},
      target ? walks(target, (destinationStations ?? []).map(at), undefined, true) : {},
    ]).then(
      ([ways, last]) => on && setFoot({ going, ways, last }),
      (e) => {
        console.warn("[walk]", e);
        if (on) setFoot({ going, ways: {}, last: {} });
      },
    );
    return () => {
      on = false;
    };
  }, [net, going, origin, target, nearby, destinationStations]);
  const walked = foot && foot.going === going ? foot : null;
  const waiting = !!(origin || target) && !walked;
  const options = useMemo(
    (): Start[] =>
      waiting
        ? []
        : !origin
          ? nearby
          : nearby.map((s) => ({ ...s, walk: walked!.ways[s.station]?.minutes ?? s.walk })),
    [origin, nearby, walked, waiting],
  );
  const ends = useMemo(
    (): Start[] | null =>
      !destinationStations
        ? null
        : waiting
          ? []
          : destinationStations.map((s) => ({ ...s, walk: walked!.last[s.station]?.minutes ?? s.walk })),
    [destinationStations, walked, waiting],
  );
  const quarter = Math.floor(now / 900e3);
  const avoid = useMemo(() => (net ? toAvoid(net, alerts) : null), [net, alerts]);
  const ways = useMemo(
    () =>
      !net || !to || !quarter
        ? []
        : options.flatMap((start) =>
            (ends ?? [null])
              .filter((e) => e?.station !== start.station)
              .map((end) => {
                const [a, b] = [net.byId.get(start.station)!, net.byId.get(end?.station ?? to)!];
                const usual = findRoutes(net, a, b, quarter * 900e3);
                const steer = avoid && (avoid.lines.size || avoid.closed.size) ? avoid : undefined;
                const plan = (at: number, round = steer) => findRoutes(net, a, b, at, round);
                const cache = new Map<number, Route[]>();
                const replan = (at: number) => {
                  const m = Math.floor(at / 60e3);
                  let r = cache.get(m);
                  if (!r) cache.set(m, (r = plan(at)));
                  return r;
                };
                return { start, end, usual, routes: steer ? plan(quarter * 900e3) : usual, replan };
              }),
          ),
    [net, to, quarter, options, ends, avoid],
  );
  // Where you might change trains: the change on screen first, then the most promising ones. Two at most, to go easy on CTA.
  const hubs = [
    ...kept.current.via,
    ...ways
      .flatMap((w) => w.routes.map((r) => ({ r, t: r.total + r.hassle + (w.start.walk ?? 0) * 60 })))
      .sort((a, b) => a.t - b.t)
      .flatMap(({ r }) => via(net!, r)),
  ]
    .filter((id, i, all) => all.indexOf(id) === i)
    .slice(0, 2);
  // On the way, only the station of the step you're on, plus the plan until you've reached the first train.
  const stage = trip && steps(trip)[trip.step];
  const legNow = trip && stage ? (stage.kind === "ride" ? stage.leg : stage.to ? 0 : null) : null;
  const boardNow = net && trip && legNow !== null ? boardAt(net, trip.route.legs[legNow]).id : null;
  const setOff = trip && !(stage?.kind === "walk" && stage.to);
  const arrivals = useFeeds(
    [...(boardNow ? [boardNow] : []), ...(setOff ? [] : [...options.map((s) => s.station), ...hubs])],
    now,
  );
  const due = Object.fromEntries(
    hubs.concat(options.map((s) => s.station)).flatMap((id) => {
      const d = arrivals.at(id).data;
      return d ? [[id, d.arrivals]] : [];
    }),
  );
  const plans = ways.map((w) => {
    const d = arrivals.at(w.start.station).data;
    return {
      ...w,
      result: net && d && now ? answer(net, w.routes, d.arrivals, w.start.walk, now, w.replan, due) : null,
    };
  });
  // Compare once every station has answered, so the first reply doesn't win by default.
  const settled = arrivals.loaded || plans.some((p) => p.start.station === kept.current.key?.split(">")[0]);
  const plan = settled ? choose(plans, kept.current.key) : undefined;
  const from = trip?.start ?? plan?.start.station ?? options[0]?.station ?? null;
  const planned = plan ? planKey(plan) : null;
  const exit: Start | null = trip
    ? trip.end
      ? { station: trip.end, walk: trip.after }
      : null
    : (plan?.end ?? null);
  const hubKey = net && plan?.result?.kind === "go" ? via(net, plan.result.option.route).join() : "";
  useEffect(() => {
    if (planned) kept.current = { going, key: planned, via: hubKey ? hubKey.split(",") : [] };
  }, [planned, going, hubKey]);
  const other = better(plans, plan);
  latest.current = { snap, view, from, going, spot, trip };
  const onFoot = net && to && origin && walked ? (walked.ways[to]?.minutes ?? walkTo(net, origin, to)) : null;
  const beside = !trip && onFoot !== null && onFoot <= CLOSE;
  const result: Answer | null = beside
    ? {
        kind: "none",
        reason: here
          ? `You're a ${onFoot} minute walk from ${placeAt(net!, to!).name}. No train needed.`
          : `It's a ${onFoot} minute walk. No train needed.`,
      }
    : origin && !nearby.length
      ? {
          kind: "none",
          reason: `There's no 'L' station within a half-hour walk of ${here ? "you" : placeAt(net!, originId!).name}. Change the trip to start from a station.`,
        }
      : destinationStations && !destinationStations.length
        ? {
            kind: "none",
            reason: `There's no 'L' station within a half-hour walk of ${placeAt(net!, to!).name}.`,
          }
        : (plan?.result ?? null);
  const routes = plan?.routes ?? [];
  const usual = plan?.usual ?? [];
  const before =
    plan && routes !== usual && net && now
      ? answer(
          net,
          usual,
          arrivals.at(plan.start.station).data?.arrivals ?? [],
          plan.start.walk,
          now,
          undefined,
          due,
        )
      : null;
  const around =
    net && avoid && result?.kind === "go" && before?.kind === "go"
      ? dodged(net, before.option.route, result.option.route, alerts, avoid)
      : [];
  // With no train to catch, the best route still says which lines to look up.
  const ridden = trip ? trip.route : result?.kind === "go" ? result.option.route : routes[0];
  const mineAlerts =
    net && ridden && !beside ? tripAlerts(net, ridden, alerts) : { trouble: [], elevators: [] };
  const goal = beside ? to : from;
  const route = origin && goal ? (walked?.ways[goal] ?? null) : null;
  const lastWalk = exit && !beside ? (walked?.last[exit.station] ?? null) : null;
  const parts = net
    ? [
        ...(route && goal ? [{ from: null, to: placeAt(net, goal).name, walk: route }] : []),
        ...(lastWalk && exit && to
          ? [{ from: placeAt(net, exit.station).name, to: placeAt(net, to).name, walk: lastWalk }]
          : []),
      ]
    : [];
  // The answer is only as fresh as the oldest list it was built from.
  const lists = plan
    ? [plan.start.station, ...(result?.kind === "go" ? hubKey.split(",").filter(Boolean) : [])]
        .map(arrivals.at)
        .filter((f, i) => !i || f.data)
    : [];
  const old = lists.some((f) => f.data && f.old);
  const asOf = lists.reduce<number | null>(
    (a, f) => (f.asOf === null ? a : a === null ? f.asOf : Math.min(a, f.asOf)),
    null,
  );
  const lostTimes = plan && !beside ? blind(lists[0], result?.kind === "none") : null;
  // The stretch to keep in colour. Plans are worked out afresh every second, so only a different route counts as a change.
  const mapKey = ridden && to && !beside ? routeKey(ridden) : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const drawn = useMemo(
    () =>
      net && ridden && mapKey
        ? { route: ridden, path: pathOf(ridden), calls: calledAt(net, ridden), used: usedAt(net, ridden) }
        : null,
    [net, mapKey],
  );
  const feet = useMemo(() => [route, lastWalk].flatMap((w) => (w ? [w.line] : [])), [route, lastWalk]);
  const show = (points: [number, number][]) => {
    if (noMap) plain.current?.show(points);
    else map.current?.toWalk(points);
  };
  const showTrip = () => {
    if (drawn) show([...drawn.path.flatMap((p) => pieces(p, 8).flatMap((x) => x.points)), ...feet.flat()]);
  };
  const openMap = () => {
    if (innerWidth < 720) setView({ kind: "map" });
    else showTrip();
  };
  const refresh = () => Promise.all([arrivals.refresh(), loadTrains()]).then((ok) => ok[0]);
  const start = () => {
    if (plan && result?.kind === "go")
      setTrip({
        route: result.option.route,
        start: plan.start.station,
        walk: plan.start.walk,
        end: plan.end?.station ?? null,
        after: plan.end?.walk ?? null,
        step: 0,
        since: Date.now(),
      });
  };
  // While you're still walking to the first train, say so if another plan has become clearly better.
  const mine =
    trip && !setOff && net && now
      ? answer(net, [trip.route], arrivals.at(trip.start).data?.arrivals ?? [], trip.walk, now, () => [], due)
      : null;
  const door = mine?.kind === "go" ? mine.option.reach + (trip?.after ?? 0) * 60e3 : Infinity;
  const sooner =
    net &&
    trip &&
    !setOff &&
    plan?.result?.kind === "go" &&
    arrivals.at(trip.start).data &&
    (plan.start.station !== trip.start || routeKey(plan.result.option.route) !== routeKey(trip.route)) &&
    door - doorAt(plan) >= 120e3
      ? `${mine?.kind === "go" ? "Faster now" : "There's a train another way"}: ${LINES[plan.result.option.arrival.line].name} Line from ${placeAt(net, plan.start.station).name}.`
      : null;
  const openAlerts = () => setView({ kind: "alerts" });

  // ---------- keep the map in step with the panel ----------
  const stationId = view.kind === "station" ? view.id : null;
  const rideId = view.kind === "train" ? view.id : null;
  const boards = useFeeds(stationId ? [stationId] : [], now);
  const board = stationId ? boards.at(stationId) : null;
  const markedStationKey = to
    ? [from, exit?.station ?? (target ? null : to), ...(drawn?.used ?? [])].filter((x) => x !== null).join()
    : "";
  const marked = useMemo(
    () => (markedStationKey ? [...new Set(markedStationKey.split(","))] : []),
    [markedStationKey],
  );
  useEffect(() => {
    map.current?.ride(rideId);
  }, [rideId, ready]);
  useEffect(() => {
    map.current?.mark(marked, stationId);
  }, [marked, stationId, ready]);
  useEffect(() => {
    map.current?.setTrip(drawn?.path ?? null, drawn?.calls ?? []);
  }, [drawn, ready]);
  const spotShown =
    near && near !== "looking" && (view.kind === "find" || view.kind === "station") ? near.spot : origin;
  useEffect(() => {
    map.current?.setHere(spotShown);
  }, [spotShown, ready]);
  useEffect(() => {
    map.current?.setGoal(target);
  }, [target, ready]);
  useEffect(() => {
    map.current?.setWalk(feet);
  }, [feet, ready]);
  const look = useRef(() => {});
  look.current = () => {
    const line =
      stage?.kind === "walk"
        ? (stage.to ? route : lastWalk)?.line
        : stage?.kind === "ride" && drawn
          ? pieces(drawn.path[stage.leg], 8).flatMap((p) => p.points)
          : null;
    if (line) show(line);
    else if (route) map.current?.toWalk(route.line);
    else map.current?.toHome(from);
  };
  useEffect(() => {
    if (trip && ready && latest.current.view.kind === "none") look.current();
  }, [trip, ready]);
  useEffect(() => {
    if (goal && ready && latest.current.view.kind === "none") look.current();
  }, [goal, going, ready]);
  const whole = useRef(() => {});
  whole.current = () => {
    map.current?.setPadding(padding());
    showTrip();
  };
  useEffect(() => {
    if (view.kind === "walk") look.current();
    if (view.kind === "map") {
      whole.current();
      return () => look.current();
    }
  }, [view.kind]);
  useEffect(() => {
    if (stationId) map.current?.toStation(stationId);
  }, [stationId]);
  useEffect(() => {
    if (!dock.current || !ready) return;
    let t = 0;
    const fit = () => {
      clearTimeout(t);
      t = window.setTimeout(() => {
        const p = padding();
        map.current?.setPadding(p);
        mapEl.current?.style.setProperty("--sheet", `${dock.current?.offsetHeight ?? 240}px`);
      }, 120);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(dock.current);
    addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      removeEventListener("resize", fit);
      clearTimeout(t);
    };
  }, [ready, padding]);
  useEffect(() => {
    if (!note || note.startsWith("Train positions") || note.startsWith("The map data")) return;
    const t = setTimeout(() => setNote(""), 6000);
    return () => clearTimeout(t);
  }, [note]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setView({ kind: "none" });
    };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, []);

  const ride = (id: string) => {
    if (snap?.trains.some((t) => `${t.line}-${t.run}` === id)) setView({ kind: "train", id });
    else setNote("That train hasn't started its run yet, so it isn't on the map.");
  };
  const close = () => setView({ kind: "none" });
  const nearMe = () => {
    setNear("looking");
    setNearLost("");
    locate().then(
      (spot) => setNear((n) => (n === "looking" ? { spot, address: null } : n)),
      (e: Error) => {
        setNear((n) => (n === "looking" ? null : n));
        setNearLost(
          e.message.replace("Pick your start station instead.", "Type an address or a station instead."),
        );
      },
    );
  };
  const openStationFinder = (near = false) => {
    setNear(null);
    setNearLost("");
    setView({ kind: "find", near });
    if (near) nearMe();
  };
  const train =
    view.kind === "train" ? snap?.trains.find((t) => `${t.line}-${t.run}` === view.id) : undefined;
  const wideScreen = noMap && innerWidth >= 720;
  const switchView = () => {
    const f = !flat;
    setFlat(f);
    map.current?.setFlat(f);
    try {
      localStorage.setItem("leaveby.view", f ? "2d" : "3d");
    } catch {
      /* fine */
    }
  };
  const live = snap?.mode === "live";

  return (
    <main className={`app view-${view.kind}`}>
      <div
        ref={mapEl}
        className="map"
        role="region"
        aria-label="Map of 'L' trains. Use Find a station for the same information as a list."
      />
      {noMap && net && (
        <PlainMap
          ref={plain}
          net={net}
          snap={snap}
          trip={[...marked, ...(stationId ? [stationId] : [])]}
          path={drawn?.path ?? null}
          calls={drawn?.calls ?? []}
          walk={feet}
          here={spotShown}
          center={stationId ?? from}
          left={wideScreen ? 390 : 0}
          onStation={(id) => setView({ kind: "station", id })}
          onTrain={(id) => setView({ kind: "train", id })}
        />
      )}

      <div className="top">
        <h1>Leaveby</h1>
        {snap && (
          <button
            className={`source ${live && !paused ? "live" : "sample"}`}
            aria-expanded={view.kind === "about"}
            onClick={() => setView(view.kind === "about" ? { kind: "none" } : { kind: "about" })}
          >
            {live
              ? paused
                ? "Not updating"
                : snap.stale
                  ? "Live, catching up"
                  : "Live"
              : "Sample trains, not live"}
          </button>
        )}
        {troubles > 0 && (
          <button
            className="source warn"
            aria-expanded={view.kind === "alerts"}
            onClick={() => setView(view.kind === "alerts" ? { kind: "none" } : { kind: "alerts" })}
          >
            {troubles} {troubles === 1 ? "alert" : "alerts"}
          </button>
        )}
      </div>

      <div className="tools">
        <button onClick={() => openStationFinder()} aria-label="Find a station">
          <Icon name="search" />
        </button>
        <button
          onClick={() => {
            close();
            look.current();
            plain.current?.home();
          }}
          aria-label={from ? "Back to my trip" : "Back to the Loop"}
        >
          <Icon name="home" />
        </button>
        {!noMap && (
          <button
            onClick={switchView}
            aria-label={flat ? "Switch to the 3D map" : "Switch to the 2D map"}
            className="word"
          >
            {flat ? "3D" : "2D"}
          </button>
        )}
        <span className={noMap ? "zoom always" : "zoom"}>
          <button
            onClick={() => {
              if (noMap) plain.current?.zoomBy(0.8);
              else map.current?.zoomBy(0.8);
            }}
            aria-label="Zoom in"
          >
            <Icon name="plus" />
          </button>
          <button
            onClick={() => {
              if (noMap) plain.current?.zoomBy(-0.8);
              else map.current?.zoomBy(-0.8);
            }}
            aria-label="Zoom out"
          >
            <Icon name="minus" />
          </button>
        </span>
      </div>

      <div className="dock" ref={dock}>
        {view.kind === "about" && (
          <section className="panel about">
            <div className="panel-head">
              <h2>{live ? "Live trains" : "Sample trains"}</h2>
              <button className="round" aria-label="Close" onClick={close}>
                <Icon name="close" />
              </button>
            </div>
            {live ? (
              <p>
                Positions and times come from CTA Train Tracker about every 20 seconds. Trains are located by
                track sensors, not GPS, so expect them to be a block or two out.
              </p>
            ) : (
              <p>
                These trains follow CTA&apos;s printed timetable, with a few late and missing ones made up to
                show the warnings. <b>Don&apos;t plan a real trip with them.</b>
              </p>
            )}
            {live && (
              <button className="link" onClick={openAlerts}>
                See CTA service alerts
              </button>
            )}
            <p className="fine">
              Data provided by Chicago Transit Authority. Independent project, not affiliated with or endorsed
              by CTA.
            </p>
            <p className="fine">
              Visits are counted, without cookies, to see how many people use Leaveby and which sites and
              countries they come from. Your location and trips are never part of that.
            </p>
          </section>
        )}
        {view.kind === "alerts" && (
          <AlertsPanel data={notices.data} failed={notices.failed} live={live} onClose={close} />
        )}
        {net && view.kind === "find" && (
          <section className="panel find">
            <div className="panel-head">
              <h2>Find a station</h2>
              <button className="round" aria-label="Close" onClick={close}>
                <Icon name="close" />
              </button>
            </div>
            <button type="button" className="near-me" disabled={near === "looking"} onClick={nearMe}>
              <Icon name="spot" />
              {near === "looking" ? "Finding you…" : "Closest to me"}
            </button>
            {nearLost && (
              <p className="problem" role="alert">
                {nearLost}
              </p>
            )}
            <StationPicker
              key={view.near ? "near" : "all"}
              net={net}
              label="Station, place or address"
              addresses
              value={near && near !== "looking" ? near.address : null}
              autoFocus={!view.near}
              onPick={(id) => {
                if (net.byId.has(id)) setView({ kind: "station", id });
                else {
                  setNearLost("");
                  setNear({ spot: placeAt(net, id), address: id });
                }
              }}
            />
            {near && near !== "looking" && (
              <Closest
                net={net}
                spot={near.spot}
                from={near.address && placeAt(net, near.address).name}
                onPick={(id) => setView({ kind: "station", id })}
                onGo={near.address ? () => setView({ kind: "plan", to: near.address! }) : null}
              />
            )}
          </section>
        )}
        {net && view.kind === "station" && (
          <StationBoard
            station={net.stations[net.byId.get(view.id)!]}
            feed={board!}
            now={now}
            onClose={close}
            onRide={ride}
            busy={now ? usuallyBusy(view.id, now, net.holidays) : null}
            holidays={net.holidays}
            alerts={stationAlerts(net.stations[net.byId.get(view.id)!], alerts)}
            onAlerts={openAlerts}
            onGo={() => setView({ kind: "plan", to: view.id })}
            onUpdate={boards.refresh}
          />
        )}
        {net && view.kind === "train" && train && (
          <TrainCard
            train={train}
            next={net.stations[net.byId.get(train.nextStation) ?? -1]}
            now={now}
            onClose={close}
            onStation={(id) => setView({ kind: "station", id })}
          />
        )}
        {view.kind === "map" && (
          <button className="primary back" onClick={close}>
            Back to my trip
          </button>
        )}
        {view.kind === "walk" && parts.length > 0 && (
          <WalkPanel parts={parts} onShow={(w) => map.current?.toWalk(w.line)} onClose={close} />
        )}
        {net && view.kind === "plan" && (
          <GoForm
            key={lost ?? view.to ?? ""}
            net={net}
            going={going}
            aim={view.to ?? null}
            places={places}
            problem={lost}
            onGo={go}
            onCancel={() => {
              if (lost) go(null);
              else close();
            }}
            onForget={() => {
              const none = { home: null, work: null };
              setPlaces(none);
              savePlaces(none);
            }}
          />
        )}
        {view.kind !== "plan" &&
          (going && net && to && trip ? (
            <TripSteps
              net={net}
              now={now}
              trip={trip}
              to={placeAt(net, to).name}
              feed={boardNow ? arrivals.at(boardNow) : null}
              before={trip.walk === null ? null : route}
              after={lastWalk}
              alerts={mineAlerts.trouble}
              sooner={sooner}
              onStep={(step) => setTrip({ ...trip, step })}
              onStop={() => setTrip(null)}
              onDone={() => {
                go(null);
                setNote("You're there. Have a good one.");
              }}
              onRide={ride}
              onWalk={() => setView({ kind: "walk" })}
              onShow={openMap}
              onAlerts={openAlerts}
              onUpdate={refresh}
            />
          ) : going && net && to ? (
            <CommuteSign
              net={net}
              now={now}
              from={beside ? null : from}
              to={to}
              walk={plan?.start.walk ?? options[0]?.walk ?? null}
              off={plan && exit ? { station: exit.station, walk: exit.walk, door: doorAt(plan) } : null}
              places={places}
              result={result?.kind === "none" && old && !lostTimes ? null : result}
              asOf={asOf}
              old={old ? (lists.find((f) => f.data && f.old)!.failed ?? "waiting") : null}
              lost={lostTimes}
              problem={
                here && !spot
                  ? "Finding your nearest station…"
                  : waiting && !beside
                    ? "Finding the way there…"
                    : null
              }
              alerts={mineAlerts}
              around={around}
              checked={notices.data ? "yes" : notices.failed ? "failed" : "waiting"}
              onAlerts={openAlerts}
              onWalk={parts.length ? () => setView({ kind: "walk" }) : null}
              other={other && !beside ? other : null}
              route={drawn?.route ?? null}
              walks={feet}
              onStart={start}
              onShow={openMap}
              onUpdate={refresh}
              onSwitch={() => {
                if (other) {
                  kept.current = {
                    going,
                    key: planKey(other.plan),
                    via: other.plan.result?.kind === "go" ? via(net, other.plan.result.option.route) : [],
                  };
                  redraw((n) => n + 1);
                }
              }}
              onFlip={() => {
                const back = here ? from : originId;
                if (back) go({ to: back, from: to });
              }}
              onEdit={() => setView({ kind: "plan" })}
              onEnd={() => go(null)}
              onRide={ride}
              onSave={(as) => {
                const p = { ...places, [as]: to };
                setPlaces(p);
                savePlaces(p);
              }}
            />
          ) : (
            <section className="sign start" aria-label="Plan a trip">
              <p className="leave">Where to?</p>
              <p>
                Pick a station, or type a place or address. We&apos;ll find the best train and tell you when
                to leave.
              </p>
              <button className="primary" disabled={!net} onClick={() => setView({ kind: "plan" })}>
                Plan a trip
              </button>
              <button className="near-me" disabled={!net} onClick={() => openStationFinder(true)}>
                <Icon name="spot" />
                Find my closest station
              </button>
              {net && <Shortcuts net={net} places={places} onPick={(id) => go({ to: id, from: "here" })} />}
            </section>
          ))}
      </div>
      <p className="note" role="status">
        {note}
      </p>
    </main>
  );
}
