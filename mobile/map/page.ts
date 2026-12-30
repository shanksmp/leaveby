// The 3D map from the website, as a page inside the app. The app sends it orders; it reports taps back.
import { TransitMap, type Padding } from "../../lib/map/transit-map";
import { decodeNetwork, type RawNetwork } from "../../lib/network";
import raw from "../../public/network.json";
import type { MapOrder, MapNews } from "../src/map-talk";

declare const START: { flat: boolean; calm: boolean; padding: Padding };
const app = (window as unknown as { ReactNativeWebView: { postMessage(s: string): void } }).ReactNativeWebView;
const tell = (m: MapNews) => app.postMessage(JSON.stringify(m));
addEventListener("error", (e) => tell({ kind: "trouble", text: String(e.message) }));
addEventListener("unhandledrejection", (e) => tell({ kind: "trouble", text: String(e.reason) }));

try {
  const net = decodeNetwork(raw as unknown as RawNetwork);
  const map: TransitMap = new TransitMap(document.getElementById("map")!, net, {
    onTrain: (id) => tell({ kind: "train", id }), onStation: (id) => tell({ kind: "station", id }), onEmpty: () => tell({ kind: "empty" }),
    onReady: () => tell({ kind: "ready" }), onLost: () => tell({ kind: "gone" }), onPicture: (ok) => tell({ kind: "picture", ok }),
    onSlow: () => { map.setFlat(true); tell({ kind: "slow" }); },
  }, { ...START, home: null });
  const orders = (o: MapOrder) => {
    if (o.do === "trip") map.setTrip(o.path && o.path.map((p) => ({ ...p, pattern: net.patterns[p.pattern] })), o.calls);
    else if (o.do === "snapshot") map.setSnapshot(o.snap);
    else if (o.do === "ride") map.ride(o.id);
    else if (o.do === "mark") map.mark(o.trip, o.selected);
    else if (o.do === "here") map.setHere(o.at);
    else if (o.do === "goal") map.setGoal(o.at);
    else if (o.do === "walk") { map.setWalk(o.lines); map.setKerbs(o.kerbs); }
    else if (o.do === "show") map.toWalk(o.points);
    else if (o.do === "station") map.toStation(o.id);
    else if (o.do === "home") map.toHome(o.id);
    else if (o.do === "guide") { const g = o.guide; map.setGuide(g?.kind === "wait" ? { ...g, pattern: net.patterns[g.pattern] } : g); }
    else if (o.do === "facing") map.setFacing(o.degrees);
    else if (o.do === "flat") map.setFlat(o.flat);
    else if (o.do === "padding") { map.setPadding(o.padding); document.body.style.setProperty("--sheet", `${o.sheet}px`); }
    else if (o.do === "speed") { const f = [...map.frameTimes].sort((a, b) => a - b); tell({ kind: "speed", frames: f.length, typical: f[f.length >> 1] ?? 0, slow: f[Math.floor(f.length * 0.95)] ?? 0 }); }
  };
  (window as unknown as { orders: typeof orders }).orders = orders;
} catch (e) { tell({ kind: "picture", ok: false }); tell({ kind: "trouble", text: String(e) }); }
