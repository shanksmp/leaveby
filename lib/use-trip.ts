// The trip you're planning or on, worked out the same way for the website and the phone app.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dodged, toAvoid, tripAlerts } from "./alerts";
import { keepWalk } from "./guide";
import { blind, Lost, missed, NOTHING, received, usable, type Feed } from "./fresh";
import { boardAt, calledAt, leaveAt, pathOf, routeKey, saveTrip, steps, usedAt, type Trip } from "./journey";
import { LINES } from "./lines";
import type { Network } from "./network";
import { answer, findRoutes, via, type Answer, type Route } from "./plan";
import { better, choose, CLOSE, doorAt, placeAt, planKey, starts, walkTo, type Spot, type Start } from "./start";
import { saveGoing, type Going } from "./trip";
import type { Alert, StationArrivals } from "./types";
import { walks, type Kerbs, type Walk } from "./walk";

/** What each app does its own way. Must be the same object on every render. */
export type Host = {
  /** Asks our server. Throws `Lost` when there's no answer. */
  getJson<T>(url: string): Promise<T>;
  /** Where the phone is, or an Error whose message can be shown. */
  locate(): Promise<Spot>;
  /** Calls `fn` now, then every so often while the app is on screen, and at once on waking. */
  usePoll(fn: (() => void) | null, every?: number): void;
};

/** Next trains at some stations, kept fresh. Each one remembers when it last updated and whether the latest try failed. */
export function useFeeds(host: Host, ids: string[], now: number) {
  const key = [...new Set(ids)].join();
  const [feeds, setFeeds] = useState<Record<string, Feed>>({});
  const stations = useMemo(() => (key ? key.split(",") : []), [key]);

  const refresh = useCallback(async () => {
    async function loadStation(id: string) {
      let data: StationArrivals;
      try {
        data = await host.getJson<StationArrivals>(`/api/arrivals?station=${id}`);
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
  }, [stations, host]);

  host.usePoll(stations.length ? refresh : null);

  const at = (id: string) => usable(feeds[id] ?? NOTHING, now);
  // A failed station counts as settled so the planner can use the other replies.
  const loaded = stations.every((id) => {
    const feed = at(id);
    return !!feed.data || !!feed.failed;
  });

  return { at, refresh, loaded };
}

/** `onLost`: we couldn't find where you are, so ask. `onGo`: the trip was changed or ended, so show it. */
export function useTrip(
  host: Host,
  {
    net,
    now,
    alerts,
    onLost,
    onGo,
  }: { net: Network | null; now: number; alerts: Alert[]; onLost(): void; onGo(): void },
) {
  const [going, setGoing] = useState<Going | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  /** The trip you've set off on, once you tap Start. */
  const [trip, setTripState] = useState<Trip | null>(null);
  const setTrip = useCallback((t: Trip | null) => {
    setTripState(t);
    saveTrip(t);
  }, []);
  const latest = useRef<{ spot: Spot | null; trip: Trip | null }>({ spot, trip });
  const told = useRef({ onLost, onGo });
  told.current = { onLost, onGo };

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
      told.current.onGo();
    },
    [setTrip],
  );
  const seen = useRef(0);
  // Where you are is looked up when a trip needs it, then once a minute as you move.
  const find = useMemo(
    () =>
      here && net
        ? () => {
            host.locate().then(
              (at) => {
                seen.current = Date.now();
                setSpot(at);
              },
              (e: Error) => {
                // One missed fix doesn't matter, but an old position would give a wrong answer.
                if (latest.current.trip || (latest.current.spot && Date.now() - seen.current < 180e3)) return; // on the way, tunnels are normal
                setSpot(null);
                setLost(e.message);
                told.current.onLost();
              },
            );
          }
        : null,
    [here, net, going, host],
  ); // every new trip looks again, even when the last one also started from here
  host.usePoll(find, 60e3);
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
  const boardNow =
    net && trip && legNow !== null && !trip.aboard ? boardAt(net, trip.route.legs[legNow]).id : null;
  /** Once aboard: the station where you get off. */
  const offNow = net && trip?.aboard && legNow !== null ? leaveAt(net, trip.route.legs[legNow]).id : null;
  const setOff = trip && !(stage?.kind === "walk" && stage.to);
  const arrivals = useFeeds(
    host,
    [
      ...(boardNow ? [boardNow] : []),
      ...(offNow ? [offNow] : []),
      ...(setOff ? [] : [...options.map((s) => s.station), ...hubs]),
    ],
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
  latest.current = { spot, trip };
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
  const [turned, setTurned] = useState<{ since: number; step: number; walk: Walk } | null>(null);
  /** You've left the way you were shown: finds a new one from where you are now, to the same station or address. */
  const turn = (at: Spot) => {
    const end =
      trip && stage?.kind === "walk" && net && to ? placeAt(net, stage.to ? trip.start : to) : null;
    if (!trip || !end) return;
    walks(at, [end]).then(
      (ways) => {
        const walk = ways[end.id];
        if (walk && latest.current.trip === trip) setTurned({ since: trip.since, step: trip.step, walk });
      },
      (e) => console.warn("[walk]", e),
    );
  };
  const underway = useRef<{ going: Going | null; to: string | null; walk: Walk | null }>({
    going: null,
    to: null,
    walk: null,
  });
  const around =
    net && avoid && result?.kind === "go" && before?.kind === "go"
      ? dodged(net, before.option.route, result.option.route, alerts, avoid)
      : [];
  // With no train to catch, the best route still says which lines to look up.
  const ridden = trip ? trip.route : result?.kind === "go" ? result.option.route : routes[0];
  const mineAlerts =
    net && ridden && !beside ? tripAlerts(net, ridden, alerts) : { trouble: [], elevators: [] };
  const goal = beside ? to : from;
  const fresh = origin && goal ? (walked?.ways[goal] ?? null) : null;
  const sameWalk = trip && underway.current.going === going && underway.current.to === goal;
  // The new way after a wrong turn.
  const again = trip && turned?.since === trip.since && turned.step === trip.step ? turned.walk : null;
  const route = trip
    ? (stage?.kind === "walk" && stage.to && again) ||
      keepWalk(sameWalk ? underway.current.walk : null, fresh, origin)
    : fresh;
  underway.current = { going, to: trip ? goal : null, walk: trip ? route : null };
  const lastWalk =
    (stage?.kind === "walk" && !stage.to && again) ||
    (exit && !beside ? (walked?.last[exit.station] ?? null) : null);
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
  /** What to draw beside the walks: crossings, and the way into the station. */
  const kerbs = useMemo((): Kerbs => {
    const shown = [route, lastWalk].filter((w): w is Walk => !!w);
    return {
      cross: shown.flatMap((w) => w.cross ?? []),
      doors: [
        ...(route?.door ? [route.line[route.line.length - 1]] : []),
        ...(lastWalk?.door ? [lastWalk.line[0]] : []),
      ],
    };
  }, [route, lastWalk]);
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
  const switchPlan = () => {
    if (!net || !other) return;
    kept.current = {
      going,
      key: planKey(other.plan),
      via: other.plan.result?.kind === "go" ? via(net, other.plan.result.option.route) : [],
    };
    redraw((n) => n + 1);
  };
  const flip = () => {
    const back = here ? from : originId;
    if (back && to) go({ to: back, from: to });
  };
  /** Opens a trip kept from before, or the likely one, with a position if we already have it. */
  const open = useCallback((g: Going | null, t: Trip | null, at?: Spot | null) => {
    setGoing(g);
    if (t) setTripState(t);
    if (at) {
      seen.current = Date.now();
      setSpot(at);
    }
  }, []);

  return {
    kerbs,
    turn,
    going,
    spot,
    lost,
    trip,
    setTrip,
    go,
    open,
    to,
    here,
    origin,
    target,
    options,
    waiting,
    arrivals,
    plan,
    plans,
    settled,
    from,
    exit,
    other,
    beside,
    result,
    around,
    mineAlerts,
    goal,
    route,
    lastWalk,
    parts,
    old,
    asOf,
    lostTimes,
    lists,
    drawn,
    feet,
    start,
    sooner,
    stage,
    boardNow,
    offNow,
    switchPlan,
    flip,
    hubKey,
  };
}
