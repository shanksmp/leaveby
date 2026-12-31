import { AttributionControl, LngLat, Map as MapView, Marker, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { toLngLat, toModel } from "../geo";
import { LINES } from "../lines";
import { better, courseAt, placeReport, type Course, middle, queues, trainLength } from "../motion";
import { projectOnTrack, trackPoint, type Network, type Pattern, type TrackPoint } from "../network";
import type { Snapshot, TrainReport } from "../types";
import { CityLight, type Fx } from "./city-layer";
import { RailLayer, type DrawnTrain } from "./rail-layer";
import { along, ELSEWHERE, type Guide, LOST, pointAt } from "../guide";
import { onPath, type Path, pieces } from "../journey";
import { FADED, stretches, trainSpot } from "./plain";
import { mapStyle, extrusion } from "./style";
import type { Kerbs } from "../walk";

type Moving = DrawnTrain & { id: string; report: TrainReport; course: Course; v: number; goal: number; seen: number };
export type MapEvents = {
  onTrain(id: string): void; onStation(id: string): void; onEmpty(): void;
  onReady(): void; onLost(id: string): void; onSlow(): void;
  /** The graphics chip stopped (false) or came back (true). */ onPicture(ok: boolean): void;
};
export type Padding = { left: number; right: number; top: number; bottom: number };

const NEAREST = 20.8; // close enough to look in at the windows
const BACK = 34, UP = 30; // metres behind and above you on foot, as in a car's navigation
const LENS = 36.87, WIDE = 62; // degrees from top to bottom of the picture: the map from above, and through your own eyes
const LOOP = { center: [-87.6315, 41.8815] as [number, number], zoom: 14.7, pitch: 60, bearing: -28 };
export const trainId = (t: TrainReport) => `${t.line}-${t.run}`;
const mark = (n: string) => { if (!performance.getEntriesByName(n).length) performance.mark(n); };

export class TransitMap {
  readonly map: MapView;
  private rails: RailLayer; private light = new CityLight(); private startFx: Fx = 2;
  private trains = new Map<string, Moving>();
  private clockSkew = 0; private lastFrame = 0; private lastPaint = 0; private raf = 0;
  private followId: string | null = null; private follow = { zoom: 16.4, blend: 0, bearing: 0, aside: 0, pitch: 63 };
  private slowFrames = 0; private goodFrames = 0; private steadyFrames = 0; private capped = false; private ratio: number; private fullRatio = 1;
  private pt = {} as TrackPoint;
  private stopWatching: () => void = () => {};
  /** Recent frame times in ms while the picture is in constant motion: read by the ?perf panel. */
  frameTimes: number[] = [];

  constructor(el: HTMLElement, private net: Network, private ev: MapEvents, private opt: { flat: boolean; calm: boolean; home: string | null; padding: Padding }) {
    setWorkerUrl(new URL("/maplibre/maplibre-gl-worker.mjs", location.href).href);
    this.ratio = Math.min(devicePixelRatio || 1, opt.flat ? 1.5 : 2); this.fullRatio = this.ratio;
    this.rails = new RailLayer(net, this.light); this.rails.flat = this.light.flat = opt.flat;
    this.map = new MapView({
      container: el, style: mapStyle(), ...this.homeView(), attributionControl: false,
      minZoom: 9.2, maxZoom: NEAREST, maxPitch: 72, pixelRatio: this.ratio, fadeDuration: opt.calm ? 0 : 200,
      maxBounds: [[-88.35, 41.45], [-87.1, 42.35]], canvasContextAttributes: { antialias: true, powerPreference: "high-performance" },
      cancelPendingTileRequestsWhileZooming: true, refreshExpiredTiles: false,
    });
    const map = this.map;
    map.setPadding(opt.padding);
    map.addControl(new AttributionControl({ compact: true }), "bottom-right");
    if (opt.flat) this.setFlat(true, false);
    this.rails.beforeFrame = (now) => this.advance(now);
    // The tracks do not wait for the city: they go on as soon as the style is in, buildings stream in after.
    // Phones start one step down: their graphics chips are much weaker and nobody misses mirror reflections at that size.
    this.startFx = this.light.level = innerWidth < 720 || matchMedia("(pointer: coarse)").matches ? 1 : 2; this.light.calm = opt.calm;
    this.light.onReady = () => queueMicrotask(() => this.plainCity());
    this.rails.onBroken = () => queueMicrotask(() => this.simple());
    // Also runs after the graphics chip resets: the map library brings back its own layers, but not ours.
    map.on("style.load", () => {
      if (map.getLayer("rails")) return;
      const fx = this.light.layers();
      map.addLayer(fx.water, "street-small"); map.addLayer(fx.buildings, "area-names");
      map.addLayer(this.rails, "area-names");
      this.setWalk(this.way); this.setKerbs(this.kerbs);
      if (this.opt.flat) map.setLayoutProperty("buildings", "visibility", "none");
      (map.getSource("stations") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: net.stations.map((s) => ({
          type: "Feature", properties: { id: s.id, name: s.name, rank: 10 - s.lines.length }, geometry: { type: "Point", coordinates: toLngLat(s.x, s.y) },
        })),
      });
      this.showTrip();
      this.cutDown = false; this.plainCity();
      map.once("render", () => { mark("map-tracks"); this.ev.onReady(); });
      map.once("idle", () => mark("map-complete"));
    });
    let gone = 0; // a reset usually takes a moment; if it lasts, show the simple map meanwhile
    map.on("webglcontextlost", () => { clearTimeout(gone); gone = window.setTimeout(() => this.ev.onPicture(false), 3000); this.stopReset = () => clearTimeout(gone); });
    map.on("webglcontextrestored", () => { clearTimeout(gone); this.ev.onPicture(true); });
    map.on("error", (e) => console.warn("[map]", e.error?.message ?? e)); // a missing tile is not worth an alarm
    this.listen(el);
    const tick = (now: number) => { this.raf = requestAnimationFrame(tick); this.schedule(now); };
    this.raf = requestAnimationFrame(tick);
  }

  private stopReset: () => void = () => {};
  /** Without our own drawing: lines, stations and trains as the map library's simple shapes. */
  private simple() {
    const map = this.map; if (!this.styled || !this.rails.broken) return;
    this.plainCity();
    if (map.getSource("lines")) return;
    const wide = (k: number) => ["interpolate", ["linear"], ["zoom"], 10, 1.6 * k, 14, 4 * k, 17, 7 * k] as never, lane = (px: number) => ["*", ["get", "lane"], px], none = { type: "FeatureCollection" as const, features: [] };
    map.addSource("lines", { type: "geojson", data: { type: "FeatureCollection", features: stretches(this.net).map((s) => ({ type: "Feature", properties: { color: s.color, under: s.under, lane: s.lane }, geometry: { type: "LineString", coordinates: s.points.map(([x, y]) => toLngLat(x, y)) } })) } });
    map.addSource("trains", { type: "geojson", data: none });
    const line = { "line-color": ["get", "color"] as never, "line-width": wide(1), "line-offset": ["interpolate", ["linear"], ["zoom"], 10, lane(1.6), 14, lane(4), 17, lane(7)] as never };
    map.addLayer({ id: "lines-above", type: "line", source: "lines", filter: ["!", ["get", "under"]], layout: { "line-join": "round" }, paint: line }, "area-names");
    map.addLayer({ id: "lines-under", type: "line", source: "lines", filter: ["get", "under"], layout: { "line-join": "round" }, paint: { ...line, "line-dasharray": [2, 1] } }, "area-names");
    map.addLayer({ id: "station-dots", type: "circle", source: "stations", paint: { "circle-color": "#fff", "circle-stroke-color": "#1b2b33", "circle-radius": wide(0.9), "circle-stroke-width": 2 } }, "area-names");
    map.addLayer({ id: "train-dots", type: "circle", source: "trains", paint: { "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-radius": wide(1.8), "circle-stroke-width": 2 } }, "area-names");
    map.addSource("trip", { type: "geojson", data: none });
    for (const under of [false, true]) map.addLayer({ id: `trip-${under ? "under" : "above"}`, type: "line", source: "trip", filter: ["==", ["get", "under"], under], layout: { "line-join": "round", "line-cap": under ? "butt" : "round" }, paint: { "line-color": ["get", "color"], "line-width": wide(1.6), ...(under ? { "line-dasharray": [2, 0.7] } : {}) } }, "station-dots");
    this.showTrip();
  }
  private trip: Path[] | null = null; private mine: ReturnType<typeof onPath> | null = null; private calls: string[] = [];
  /** The stretch you'll ride, kept in full colour while the other lines fade. Null brings them all back. */
  setTrip(trip: Path[] | null, calls: string[]) { this.trip = trip; this.mine = trip && onPath(trip); this.calls = calls; this.rails.setTrip(trip, calls); this.showTrip(); }
  private showTrip() {
    const map = this.map, { trip } = this; if (!this.styled || !map.getLayer("rails")) return;
    const on = ["in", ["get", "id"], ["literal", this.calls]] as never, pick = (yes: unknown, no: unknown) => (trip ? ["case", on, yes, no] : yes) as never;
    map.setPaintProperty("station-names", "text-opacity", pick(1, 0.45));
    map.setLayoutProperty("station-names", "symbol-sort-key", (trip ? ["case", on, 0, ["get", "rank"]] : ["get", "rank"]) as never); // your stops get their names first
    if (!map.getSource("lines")) return;
    for (const l of ["lines-above", "lines-under"]) map.setPaintProperty(l, "line-color", trip ? FADED : ["get", "color"]);
    map.setPaintProperty("station-dots", "circle-opacity", pick(1, 0.5)); map.setPaintProperty("station-dots", "circle-stroke-opacity", pick(1, 0.35));
    (map.getSource("trip") as GeoJSONSource).setData({ type: "FeatureCollection", features: (trip ?? []).flatMap((p) => pieces(p)).map((s) => ({ type: "Feature", properties: { color: s.color, under: s.under }, geometry: { type: "LineString", coordinates: s.points.map(([x, y]) => toLngLat(x, y)) } })) });
  }
  private dotsAt = 0;
  private trainDots(now: number) {
    if (!this.rails.broken || now - this.dotsAt < 250) return;
    this.dotsAt = now;
    (this.styled ? (this.map.getSource("trains") as GeoJSONSource | undefined) : undefined)?.setData({ type: "FeatureCollection", features: [...this.trains.values()].map((t) => ({ type: "Feature", properties: { color: !this.mine || this.mine(t) ? LINES[t.line].color : FADED }, geometry: { type: "Point", coordinates: toLngLat(...trainSpot(t)) } })) });
  }
  /** False while the graphics chip is resetting: the map library then has no layers to ask about. */
  private get styled() { return !!(this.map as { style?: unknown }).style; }

  /** MapLibre's own buildings are drawn only when ours are not. */
  private plainCity() {
    if (!this.styled || !this.map.getLayer("buildings")) return;
    const ours = this.light.on && this.light.ready;
    this.map.setPaintProperty("buildings", "fill-extrusion-opacity", ours ? 0 : 1);
    // Ours are cut down as they are drawn; theirs need telling, and only while they show.
    const low = !ours && (this.followId !== null || this.guide?.kind === "walk"); if (low === this.cutDown) return; this.cutDown = low;
    this.map.setPaintProperty("buildings", "fill-extrusion-height", extrusion("render_height", low)); this.map.setPaintProperty("buildings", "fill-extrusion-base", extrusion("render_min_height", low));
  }
  private cutDown = false;
  private setFx(level: Fx) { this.light.level = level; this.plainCity(); this.map.triggerRepaint(); }

  private homeView() {
    const i = this.opt.home ? this.net.byId.get(this.opt.home) : undefined, small = innerWidth < 720;
    const view = { ...LOOP, zoom: small ? 14.15 : LOOP.zoom };
    if (i !== undefined) view.center = toLngLat(this.net.stations[i].x, this.net.stations[i].y);
    return this.opt.flat ? { ...view, pitch: 0, bearing: 0, zoom: view.zoom - 0.6 } : view;
  }

  // ---------- drawing only as often as the eye can tell ----------
  private schedule(now: number) {
    const { map } = this;
    const steady = this.followId !== null || (this.guide && this.guide.kind !== "walk") || map.isMoving();
    if (steady) {
      const dt = now - this.lastPaint;
      if (this.lastPaint && dt < 250) { this.frameTimes.push(dt); if (this.frameTimes.length > 1200) this.frameTimes.splice(0, 600); this.govern(dt); }
      this.lastPaint = now; map.triggerRepaint();
      return;
    }
    // Standing still, a train crossing the screen at a few pixels a second needs fewer frames.
    const px = 18 / this.rails.scales().mpp, fps = Math.min(60, Math.max(8, px * 5));
    if (now - this.lastPaint >= 1000 / fps - 4) { this.lastPaint = now; map.triggerRepaint(); }
  }

  /** If the device cannot keep up, lower the picture resolution a step before anything stutters. */
  private govern(dt: number) {
    if (dt > (this.capped ? 42 : 25)) this.slowFrames++; else this.goodFrames++;
    if (dt > 30 && dt < 37) this.steadyFrames++;
    if (this.slowFrames + this.goodFrames < 90) return;
    const struggling = this.slowFrames > 36, steady = this.steadyFrames > 72;
    this.slowFrames = this.goodFrames = this.steadyFrames = 0;
    if (!struggling) return;
    // Fine effects go first, then sharpness, then the rest of the effects, and only then the 3D view.
    if (this.light.on && this.light.level === 2) return this.setFx(1);
    if (this.ratio <= 1 && steady && !this.capped) {
      // An even 30 a second that a lighter picture didn't change is a limit set by the browser (battery saving),
      // not a struggling device. Give the sharp picture back and stay in 3D.
      this.capped = true; this.setFx(this.startFx); this.ratio = this.fullRatio; this.map.setPixelRatio(this.ratio);
      return;
    }
    if (this.ratio > 1) { this.ratio = Math.max(1, this.ratio - 0.5); this.map.setPixelRatio(this.ratio); }
    else if (this.light.on) this.setFx(0);
    else if (!this.opt.flat) this.ev.onSlow();
  }

  // ---------- trains ----------
  setSnapshot(s: Snapshot) {
    const first = !this.trains.size;
    this.clockSkew = s.at - Date.now();
    if (Math.abs(this.clockSkew) < 30e3) this.clockSkew = 0; // shared answers are a few seconds old; that is not a wrong clock
    const now = this.time();
    for (const r of s.trains) {
      const id = trainId(r), have = this.trains.get(id), found = placeReport(this.net, r, have?.pattern);
      if (!found) continue;
      const course = have ? better(have.course, found) : found;
      const goal = courseAt(course, now);
      if (!have) {
        this.trains.set(id, { id, report: r, course, pattern: course.pattern, line: r.line, s: goal, goal, v: 0, alpha: first ? 1 : 0, selected: id === this.followId, seen: now });
        continue;
      }
      if (course.pattern !== have.pattern) {
        // Same stretch of rail under another route name: carry on from where it is. Otherwise start again there.
        const at = this.where(have), here = projectOnTrack(course.pattern, at.x, at.y, Math.max(0, goal - 1500), Math.min(course.pattern.len, goal + 1500));
        if (here.off < 30) have.s = here.s;
        else { have.s = goal; have.v = 0; have.alpha = 0; }
        have.pattern = course.pattern;
      } else if (Math.abs(goal - have.s) > 1600) { have.s = goal; have.v = 0; have.alpha = 0; } // report corrected itself by a mile: fade in there
      have.course = course; have.report = r; have.seen = now;
    }
    this.spread((t) => first || t.alpha === 0);
    mark("map-trains");
    this.map.triggerRepaint();
  }
  private time() { return Date.now() + this.clockSkew; }
  private where(t: Moving) { const p = t.pattern, i = Math.min(p.n - 1, Math.round(t.s / p.step)); return { x: p.x[i], y: p.y[i] }; }

  private advance(frame: number) {
    const dt = this.lastFrame ? (frame - this.lastFrame) / 1000 : 0, now = this.time();
    this.lastFrame = frame;
    const back = dt > 2; // from a background tab
    const room = new Map<Moving, number>();
    if (!back) for (const q of queues([...this.trains.values()])) room.set(q.behind, Math.min(q.room, room.get(q.behind) ?? Infinity));
    for (const t of this.trains.values()) {
      const gone = now - t.seen > 75e3 || (t.goal >= t.pattern.len - 1 && now - t.seen > 45e3);
      t.alpha = Math.max(0, Math.min(1, t.alpha + (gone ? -1 : 1) * dt * 1.6));
      if (gone && t.alpha === 0) { this.trains.delete(t.id); if (t.id === this.followId) this.ev.onLost(t.id); continue; }
      const goal = courseAt(t.course, now);
      if (back) { t.s = goal; t.v = 0; t.goal = goal; continue; }
      if (dt > 0) {
        // Steer towards where the train should be: always forwards, with believable speeding up and braking.
        const pace = Math.max(0, (goal - t.goal) / dt), gap = goal - t.s;
        const cap = 25 + Math.max(0, gap) / 30, want = Math.max(0, Math.min(cap, Math.min(pace, 40) + gap * 0.3));
        const free = Math.max(0, room.get(t) ?? Infinity), most = 3.2 * dt; // never into the train in front
        t.v += Math.max(-most * 1.6, Math.min(most, Math.min(want, Math.sqrt(5 * free)) - t.v));
        t.v = Math.min(Math.max(0, t.v), free / dt);
        t.s = Math.min(t.pattern.len, t.s + t.v * dt);
        t.goal = goal;
      }
      t.selected = t.id === this.followId;
    }
    if (back) this.spread(() => true);
    this.rails.trains = [...this.trains.values()]; this.trainDots(frame); this.label(frame);
  }
  /** Trains that have just been placed line up behind the one in front instead of standing inside it. */
  private spread(may: (t: Moving) => boolean) {
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (const q of queues([...this.trains.values()])) if (q.room < 0 && may(q.behind) && middle(q.behind) > trainLength(q.behind.pattern) / 2) { q.behind.s = middle(q.behind) + q.room - 0.5; moved = true; }
      if (!moved) return;
    }
  }

  // ---------- riding along ----------
  ride(id: string | null) {
    if (id === this.followId) return;
    const was = this.followId;
    this.followId = id && this.trains.has(id) ? id : null;
    const on = this.followId !== null, m = this.map;
    for (const h of [m.scrollZoom, m.dragPan, m.dragRotate, m.touchZoomRotate, m.touchPitch, m.doubleClickZoom]) if (on) h.disable(); else h.enable();
    this.light.low = on && !this.opt.flat && "tracks"; this.plainCity();
    if (!on) { if (was) { m.stop(); if (m.getZoom() > 17) this.go({ center: m.getCenter().toArray() as [number, number], zoom: 16.4, pitch: this.opt.flat ? 0 : 60 }); } return; }
    m.stop(); this.flight = null; this.follow = { zoom: innerWidth < 720 ? 17.7 : 18.3, blend: 0, bearing: m.getBearing(), aside: 0, pitch: 60 };
    this.camera();
  }
  private tag: HTMLElement | null = null; private tagged = 0;
  /** A label over the front of the train you're following: its next stop, and how far away that is. */
  private label(now: number) {
    const t = this.followId ? this.trains.get(this.followId) : undefined;
    if (!t) { this.tag?.remove(); this.tag = null; return; }
    if (!this.tag) { this.tag = document.createElement("div"); this.tag.className = "tag"; this.tag.setAttribute("aria-hidden", "true"); this.map.getContainer().append(this.tag); this.tagged = 0; }
    const front = middle(t) + trainLength(t.pattern) / 2;
    if (now - this.tagged > 500) {
      this.tagged = now; const stop = t.pattern.stops[t.course.next], far = stop.s - t.s, feet = far * 3.281;
      this.tag.textContent = `${far < 25 ? "At " : ""}${this.net.stations[stop.station].name}${far < 25 ? "" : ` in ${feet < 950 ? `${Math.max(50, Math.round(feet / 50) * 50)} ft` : `${(far / 1609.34).toFixed(1)} mi`}`}`;
      this.tag.style.borderColor = LINES[t.line].color;
    }
    const at = this.rails.trainPoint(t, Math.min(t.pattern.len, front - 6), this.rails.scales().track, this.pt), q = this.rails.project(at.x, at.y, at.z + 7);
    this.tag.style.visibility = q ? "" : "hidden"; if (q) this.tag.style.transform = `translate(${q[0].toFixed(1)}px, ${q[1].toFixed(1)}px) translate(-50%, -100%)`;
  }
  private camera() {
    let last = performance.now();
    const id = this.followId, start = { c: this.map.getCenter(), z: this.map.getZoom(), p: this.map.getPitch() };
    const step = (now: number) => {
      if (this.followId !== id || !id) return;
      requestAnimationFrame(step);
      const t = this.trains.get(id); if (!t) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const f = this.follow; f.blend = this.opt.calm ? 1 : Math.min(1, f.blend + dt / 1.8);
      const e = f.blend < 0.5 ? 4 * f.blend ** 3 : 1 - (-2 * f.blend + 2) ** 3 / 2;
      const at = this.rails.trainPoint(t, t.s, this.rails.scales().track, this.pt), [lng, lat] = toLngLat(at.x, at.y);
      if (!this.opt.flat) this.light.low = at.under ? "street" : "tracks"; // underground trains are drawn on the street above
      if (!this.opt.calm && !this.opt.flat) {
        // Look along the track from behind and to one side, turning slowly.
        const heading = (Math.atan2(at.dx, at.dy) * 180) / Math.PI - 32 + f.aside, turn = ((heading - f.bearing + 540) % 360) - 180;
        f.bearing += turn * Math.min(1, dt * 0.55);
      }
      this.map.jumpTo({
        center: [start.c.lng + (lng - start.c.lng) * e, start.c.lat + (lat - start.c.lat) * e],
        zoom: start.z + (f.zoom - start.z) * e, pitch: this.opt.flat ? 0 : start.p + (f.pitch - start.p) * e, bearing: f.bearing,
      });
    };
    requestAnimationFrame(step);
  }

  // ---------- through your own eyes ----------
  private guide: Guide<Pattern> | null = null; private view = { key: "", aside: 0, tilt: 0, touched: 0, from: { x: 0, y: 0, z: 0, pitch: 0, bearing: 0, fov: LENS }, blend: 0, bearing: 0, x: 0, y: 0, h: 0, s: 0, within: 0 };
  private puck: Marker | null = null; private facing: number | null = null; private turned = 0;
  /** Which way the phone faces, in degrees from north. Null: not known, so the arrow points along the way. */
  setFacing(degrees: number | null) { this.facing = degrees; }
  /** Shows the trip from where you are: walking, on the platform, or at the front of your train. Null goes back to the map from above. */
  setGuide(g: Guide<Pattern> | null) {
    const was = this.guide, m = this.map, v = this.view; if (this.opt.flat) g = null;
    if (!g && !was) return;
    this.guide = g; this.light.eyes = !!g; this.rails.vivid = !!g && g.kind !== "walk";
    if (this.styled && this.map.getLayer("street-names")) { for (const id of ["street-names", "walk-edge", "walk-line", "crossing", "door", "door-name"]) this.map.setLayoutProperty(id, "visibility", g && g.kind !== "walk" ? "none" : "visible"); /* they'd show through the platform */ this.map.setLayoutProperty("street-names", "text-pitch-alignment", g ? "viewport" : "auto"); } // names lie on the street, not on the platform
    for (const el of [this.me, this.flag]) if (el) el.getElement().style.visibility = g ? "hidden" : "";
    this.plainCity(); if (g?.kind !== "walk") { this.puck?.remove(); this.puck = null; this.rails.halo = null; v.within = 0; }
    if (!g) {
      this.light.low = false; m.setVerticalFieldOfView(LENS); m.setMaxZoom(NEAREST); m.setMaxPitch(72); if (!this.followId) m.setBearing(LOOP.bearing); // not the way you happened to be facing
      for (const h of this.handlers()) h.enable();
      return;
    }
    const key = g.kind === "walk" ? "walk" : g.kind === "wait" ? `${g.pattern.index} ${g.s}` : g.train;
    if (was?.kind === "walk" && g.kind === "walk") { const a = was.line, b = g.line; if (a.length !== b.length || a[0]?.join() !== b[0]?.join() || a.at(-1)?.join() !== b.at(-1)?.join()) v.s = -1; } // a new way there: find your place on it afresh
    if (was && key === v.key) return;
    if (!was) { if (this.followId) this.ride(null);  m.setMaxPitch(85); m.setMaxZoom(23); for (const h of this.handlers()) h.disable(); }
    m.stop(); this.flight = null;
    const c = m.getCenter(), [x, y] = toModel(c.lng, c.lat);
    Object.assign(v, { key, aside: 0, tilt: 0, blend: 0, bearing: m.getBearing(), from: { x, y, z: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing(), fov: m.getVerticalFieldOfView() }, h: 0, s: -1 });
    if (!was) this.see();
  }
  private handlers() { const m = this.map; return [m.scrollZoom, m.dragPan, m.dragRotate, m.touchZoomRotate, m.touchPitch, m.doubleClickZoom]; }
  /** Where your eyes are and a point you're looking towards. Null when we can't tell, as when CTA stops showing your train. */
  private eyes(g: Guide<Pattern>, dt: number): { x: number; y: number; h: number; tx: number; ty: number } | null {
    const p = this.pt;
    if (g.kind === "walk") {
      // Slide along the blue line, not straight to each new location, so corners aren't cut and a jumpy signal doesn't throw you across the street.
      const v = this.view, near = g.at && along(g.line, g.at, v.s < 0 ? undefined : v.s), on = near && near.off < ELSEWHERE ? near : { s: 0, off: 0 }, lost = on.off > LOST;
      const back = v.s - on.s, to = back > 0 && back < 6 ? v.s : on.s; // a location wobbles by a few metres: don't step backwards for that
      v.s = v.s < 0 || this.opt.calm || Math.abs(back) > 150 ? on.s : v.s + (to - v.s) * (1 - Math.exp(-dt * 1.4)); this.light.low = "tracks";
      const [x, y] = lost ? [g.at!.x, g.at!.y] : pointAt(g.line, v.s), [ax, ay] = lost ? [x, y] : pointAt(g.line, v.s - 8), [bx, by] = pointAt(g.line, v.s + 22);
      return { x, y, h: UP, tx: x + bx - ax, ty: y + by - ay };
    }
    if (g.kind === "wait") {
      const s = Math.min(g.pattern.len - 1, g.s + 48);
      const to = trackPoint(g.pattern, Math.max(0, s - 70), p), tx = to.x, ty = to.y, at = trackPoint(g.pattern, s, p); this.light.low = at.under && "street";
      const aside = 6.7 + 4.4 * at.wide; // the middle of the platform beside your track, as rail-layer draws it
      return { x: at.x + at.dy * aside, y: at.y - at.dx * aside, h: at.z + 3, tx, ty };
    }
    const t = this.trains.get(g.train); if (!t) return null;
    const s = Math.min(t.pattern.len, middle(t) + trainLength(t.pattern) / 2 + 0.8), far = this.rails.trainPoint(t, Math.min(t.pattern.len, s + 45), 1, p), fx = far.x, fy = far.y;
    const at = this.rails.trainPoint(t, s, 1, p); this.light.low = at.under && "street"; // in a tunnel there are no buildings to see
    const end = t.pattern.len - s < 20; // no track ahead at the end of the line
    return { x: at.x, y: at.y, h: at.z + 4.4, tx: end ? at.x + at.dx : fx, ty: end ? at.y + at.dy : fy };
  }
  private see() {
    let last = performance.now(); const v = this.view, short = (a: number) => ((a + 540) % 360 + 360) % 360 - 180;
    const step = (now: number) => {
      const g = this.guide; if (!g || !this.styled) return;
      requestAnimationFrame(step);
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const e = this.eyes(g, dt); if (!e) return;
      // A location arrives about once a second, so glide between them. Trains already move smoothly.
      const near = v.h && Math.hypot(e.x - v.x, e.y - v.y) < 150, walk = g.kind === "walk", k = walk && near && !this.opt.calm ? 1 - Math.exp(-dt * 6) : 1;
      v.x = near ? v.x + (e.x - v.x) * k : e.x; v.y = near ? v.y + (e.y - v.y) * k : e.y; v.h = v.h ? v.h + (e.h - v.h) * Math.min(1, dt * 3) : e.h;
      if (now - v.touched > 4000 && !this.opt.calm) { const back = Math.exp(-dt * 2.2); v.aside *= back; v.tilt *= back; } // looked round: turn back to the way ahead
      const ahead = (Math.atan2(e.tx - e.x, e.ty - e.y) * 180) / Math.PI;
      v.blend = this.opt.calm ? 1 : Math.min(1, v.blend + dt / 2.2);
      const b = v.blend < 0.5 ? 4 * v.blend ** 3 : 1 - (-2 * v.blend + 2) ** 3 / 2, f = v.from;
      v.bearing = v.blend < 1 ? f.bearing + short(ahead - f.bearing) * b : v.bearing + short(ahead - v.bearing) * Math.min(1, dt * 2.6);
      const pitch = Math.max(walk ? 40 : 50, Math.min(walk ? 74 : 84, (walk ? 62 : 80) + v.tilt)), bearing = v.bearing + v.aside, fov = f.fov + (WIDE - f.fov) * b;
      // The map is told which spot on the ground is in the middle, so work that out from the eyes.
      const away = v.h / Math.cos((pitch * Math.PI) / 180), out = away * Math.sin((pitch * Math.PI) / 180), turn = (bearing * Math.PI) / 180;
      const back = walk ? BACK : 0, x = v.x + Math.sin(turn) * (out - back), y = v.y + Math.cos(turn) * (out - back), px = (0.5 / Math.tan((WIDE * Math.PI) / 360)) * this.map.getCanvas().clientHeight;
      const zoom = Math.log2((40075016.686 * Math.cos((41.88 * Math.PI) / 180) * px) / (512 * away)), hop = Math.min(5, Math.max(0, Math.log2(Math.hypot(x - f.x, y - f.y) / 250))) * Math.sin(Math.PI * b); // rise over the city on a long way
      this.map.setVerticalFieldOfView(fov);
      this.map.jumpTo({ center: toLngLat(f.x + (x - f.x) * b, f.y + (y - f.y) * b), zoom: f.z + (zoom - f.z) * b - (v.blend < 1 ? hop : 0), pitch: f.pitch + (pitch - f.pitch) * b, bearing });
      if (g.kind === "walk") {
        const off = g.at ? Math.hypot(g.at.x - v.x, g.at.y - v.y) : Infinity, known = off < ELSEWHERE; v.within += ((known ? Math.max(g.at!.within ?? 0, off) : 0) - v.within) * Math.min(1, dt * 2);
        this.turned = this.opt.calm || !this.puck ? this.facing ?? v.bearing : this.turned + short((this.facing ?? v.bearing) - this.turned) * Math.min(1, dt * 9);
        this.pointer(known ? this.turned : null); this.rails.halo = known && v.within > 4 ? { x: v.x, y: v.y, r: v.within } : null;
      }
      const flag = this.flag; if (flag) { const [gx, gy] = toModel(flag.getLngLat().lng, flag.getLngLat().lat); flag.getElement().style.visibility = (gx - v.x) * Math.sin(turn) + (gy - v.y) * Math.cos(turn) > 5 - back ? "" : "hidden"; } // never a pin for something behind you
    };
    requestAnimationFrame(step);
  }

  /** The arrow for you, lying on the blue line. Null when we don't know where you are: the walk still shows, but no arrow claims a spot. */
  private pointer(facing: number | null) {
    if (facing === null) { this.puck?.remove(); this.puck = null; return; }
    if (!this.puck) {
      const el = document.createElement("div"); el.className = "puck"; el.setAttribute("aria-label", "You are here");
      el.innerHTML = '<svg viewBox="0 0 48 48" width="56" height="56"><circle cx="24" cy="24" r="22" fill="#fff"/><path d="M24 7 37 38 24 31 11 38Z" fill="#0b6fa4"/></svg>';
      this.puck = new Marker({ element: el, rotationAlignment: "map", pitchAlignment: "map" }).setLngLat(toLngLat(this.view.x, this.view.y)).addTo(this.map);
    }
    this.puck.setLngLat(toLngLat(this.view.x, this.view.y)).setRotation(facing);
  }

  // ---------- camera moves ----------
  private flight: { to: { center: [number, number]; zoom: number; pitch?: number; bearing?: number }; until: number; line?: [number, number][] } | null = null;
  private go(o: { center: [number, number]; zoom: number; pitch?: number; bearing?: number }, line?: [number, number][]) {
    if (this.guide) return;
    const to = { ...o, padding: this.opt.padding };
    this.flight = { to: o, until: performance.now() + 1600, line };
    if (this.opt.calm) return void this.map.jumpTo(to);
    this.map.flyTo({ ...to, duration: 1600, essential: false, curve: 1.3 });
  }
  toStation(id: string) {
    const s = this.net.stations[this.net.byId.get(id)!];
    this.go({ center: toLngLat(s.x, s.y), zoom: Math.max(15.4, Math.min(16.5, this.map.getZoom())), pitch: this.opt.flat ? 0 : 60 });
  }
  toHome(home: string | null) { this.opt.home = home; this.go(this.homeView()); }
  private me: Marker | null = null;
  /** The dot that shows where you are. */
  setHere(at: { x: number; y: number } | null) {
    if (!at) { this.me?.remove(); this.me = null; return; }
    if (!this.me) { const el = document.createElement("div"); el.className = "me"; el.setAttribute("aria-label", "You are here"); this.me = new Marker({ element: el }); }
    this.me.setLngLat(toLngLat(at.x, at.y)).addTo(this.map); this.me.getElement().style.visibility = this.guide ? "hidden" : "";
  }
  private flag: Marker | null = null;
  /** The pin at the address you're going to. */
  setGoal(at: { x: number; y: number; name: string } | null) {
    this.flag?.remove(); this.flag = null; if (!at) return;
    const el = document.createElement("div"); el.className = "goal"; el.setAttribute("aria-label", `Going to ${at.name}`);
    this.flag = new Marker({ element: el, anchor: "bottom-left" }).setLngLat(toLngLat(at.x, at.y)).addTo(this.map);
  }
  private way: [number, number][][] = [];
  /** The ways on foot, drawn as blue lines: to the train and, for an address, from it. */
  setWalk(lines: [number, number][][]) {
    this.way = lines; if (!this.styled) return;
    (this.map.getSource("walk") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: lines.map((line) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.map(([x, y]) => toLngLat(x, y)) } })) });
  }
  private kerbs: Kerbs = { cross: [], doors: [] };
  /** Crosswalks and station entrances beside the walks. */
  setKerbs(k: Kerbs) {
    this.kerbs = k; if (!this.styled) return;
    const quad = (kind: string, m: [number, number], u: [number, number], along: number, wide: number) => { const at = (i: number, j: number) => toLngLat(m[0] + u[0] * along * i - u[1] * wide * j, m[1] + u[1] * along * i + u[0] * wide * j), p = at(-1, -1); return { type: "Feature" as const, properties: { kind }, geometry: { type: "Polygon" as const, coordinates: [[p, at(1, -1), at(1, 1), at(-1, 1), p]] } }; };
    const roads: ReturnType<typeof quad>[] = [], stripes: ReturnType<typeof quad>[] = [];
    for (const [a, b] of k.cross) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 3 || L > 60) continue;
      const u: [number, number] = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = Math.max(2, Math.floor(L / 1.2)); roads.push(quad("road", [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], u, L / 2, 3));
      for (let i = 0; i < n; i++) { const s = ((i + 0.5) * L) / n; stripes.push(quad("stripe", [a[0] + u[0] * s, a[1] + u[1] * s], u, 0.3, 2.7)); }
    }
    (this.map.getSource("kerb") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [...roads, ...stripes, ...k.doors.map(([x, y]) => ({ type: "Feature" as const, properties: { kind: "door" }, geometry: { type: "Point" as const, coordinates: toLngLat(x, y) } }))] });
  }
  /** Shows the whole of a walk or a ride, from above enough to follow it. */
  toWalk(line: [number, number][]) {
    if (this.guide) return;
    const all = line.map(([x, y]) => toLngLat(x, y)), lng = all.map((p) => p[0]), lat = all.map((p) => p[1]), p = this.opt.padding;
    const bearing = this.opt.flat ? 0 : this.map.getBearing(), pitch = this.opt.flat ? 0 : 40, edge = innerWidth < 720 ? 45 : 90;
    const free = Math.max(160, innerHeight - p.top - p.bottom), side = Math.min(edge, free / 5);
    // The camera already allows for the panel, so only the margin is asked for here, with more on the right for the buttons.
    this.map.setPadding(p);
    const cam = this.map.cameraForBounds([[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]], { padding: { top: side, bottom: side + 24, left: side, right: side + (innerWidth < 720 ? 50 : 30) }, bearing, pitch, maxZoom: 16.6 });
    if (cam?.center && cam.zoom !== undefined) { const c = LngLat.convert(cam.center); this.go({ center: [c.lng, c.lat], zoom: cam.zoom, pitch, bearing }, line); }
  }
  zoomBy(d: number) {
    if (this.guide) return;
    if (this.followId) this.follow.zoom = Math.max(13, Math.min(NEAREST, this.follow.zoom + d));
    else this.map.easeTo({ zoom: this.map.getZoom() + d, duration: this.opt.calm ? 0 : 260 });
  }
  // ---------- turning round ----------
  /** Turns the view. On a train it circles the train, and stays at that angle as the track bends. */
  private look(turn: number, tilt = 0) {
    if (this.guide) { const v = this.view; v.touched = performance.now(); v.aside += turn; v.tilt = Math.max(-30, Math.min(4, v.tilt + tilt)); return; }
    if (this.followId) { const f = this.follow; f.aside += turn; f.bearing += turn; f.pitch = Math.max(25, Math.min(72, f.pitch + tilt)); return; }
    this.flight = null; this.map.jumpTo({ bearing: this.map.getBearing() + turn });
  }
  setPadding(p: Padding) {
    const was = this.opt.padding; this.opt.padding = p;
    if (was.left === p.left && was.right === p.right && was.top === p.top && was.bottom === p.bottom) return;
    // A panel opening mid-flight must not cancel the flight: aim again, allowing for the panel. A whole trip is also measured again, so it fills the new space.
    if (this.flight && performance.now() < this.flight.until && !this.followId) return this.flight.line ? this.toWalk(this.flight.line) : this.go(this.flight.to);
    if (this.opt.calm || this.followId || this.guide) this.map.setPadding(p); else this.map.easeTo({ padding: p, duration: 350 });
  }
  setFlat(flat: boolean, move = true) {
    if (flat) this.setGuide(null);
    this.opt.flat = flat; this.rails.flat = this.light.flat = flat; this.plainCity();
    if (this.styled && this.map.getLayer("buildings")) this.map.setLayoutProperty("buildings", "visibility", flat ? "none" : "visible");
    this.map.setMaxPitch(flat ? 0 : 72);
    if (!flat) this.map.dragRotate.enable();
    if (move && !this.followId) { const o = flat ? { pitch: 0, bearing: 0 } : { pitch: LOOP.pitch, bearing: LOOP.bearing }; if (this.opt.calm) this.map.jumpTo(o); else this.map.easeTo({ ...o, duration: 700 }); }
  }
  mark(trip: string[], selected: string | null) { this.rails.markStations(trip, selected); }
  /** For checks: which effects are running. */
  get effects() { return this.light.ready && this.light.on ? this.light.level : 0; }
  get trainCount() { return this.trains.size; }

  /** What is under a finger or cursor: trains first, then stations. */
  private pick(x: number, y: number, reach: number) {
    if (!this.rails.placed) return null;
    const track = this.rails.scales().track; let best = reach, hit: { train?: string; station?: string } | null = null;
    for (const t of this.trains.values()) {
      const at = this.rails.trainPoint(t, t.s, track, this.pt);
      for (const back of [0, -35, 35]) { // long trains can be tapped along their length
        const q = this.rails.project(at.x + at.dx * back, at.y + at.dy * back, at.z + 3), d = q ? Math.hypot(q[0] - x, q[1] - y) : Infinity;
        if (d < best) { best = d; hit = { train: t.id }; }
      }
    }
    if (hit && best < 13) return hit;
    for (const s of this.net.stations) {
      const q = this.rails.project(s.x, s.y, s.z), d = q ? Math.hypot(q[0] - x, q[1] - y) : Infinity;
      if (d < best) { best = d; hit = { station: s.id }; }
    }
    return hit;
  }
  private listen(el: HTMLElement) {
    const canvas = this.map.getCanvas();
    this.map.on("click", (e) => {
      const hit = this.pick(e.point.x, e.point.y, (e.originalEvent as PointerEvent).pointerType === "touch" ? 30 : 20);
      if (hit?.train) this.ev.onTrain(hit.train); else if (hit?.station) this.ev.onStation(hit.station); else this.ev.onEmpty();
    });
    const down = new Map<number, [number, number]>(); let checked = 0;
    // How far apart two fingers are, and which way the line between them points, in degrees.
    const pair = () => { const [a, b] = [...down.values()], x = b[0] - a[0], y = b[1] - a[1]; return { far: Math.max(1, Math.hypot(x, y)), way: (Math.atan2(y, x) * 180) / Math.PI }; };
    const turned = (from: number, to: number) => ((to - from + 540) % 360) - 180;
    const start = (e: PointerEvent) => { this.flight = null; down.set(e.pointerId, [e.clientX, e.clientY]); };
    const move = (e: PointerEvent) => {
      const from = down.get(e.pointerId);
      if (from && (this.followId || this.guide)) { // on a train: one finger looks around it, two fingers zoom and turn
        const was = down.size === 2 ? pair() : null; down.set(e.pointerId, [e.clientX, e.clientY]);
        if (was) { const is = pair(); this.zoomBy(Math.log2(is.far / was.far)); this.look(-turned(was.way, is.way)); } else if (down.size === 1) this.look((from[0] - e.clientX) * 0.35, (from[1] - e.clientY) * 0.25);
      }
      if (!down.size && e.pointerType === "mouse" && e.timeStamp - checked > 90) {
        checked = e.timeStamp; const r = el.getBoundingClientRect();
        canvas.style.cursor = this.pick(e.clientX - r.left, e.clientY - r.top, 16) ? "pointer" : "";
      }
    };
    const up = (e: PointerEvent) => { down.delete(e.pointerId); };
    // Trackpads: two fingers sideways turn the map, up and down zoom. Judged by the last moments of movement, not the first
    // touch, so a swipe may start crooked, and may follow a zoom that is still coasting. It takes a clear change to switch.
    let swiped = 0, sideways = false, across = 0, along = 0;
    const wheel = (e: WheelEvent) => {
      const since = e.timeStamp - swiped, keep = since > 160 ? 0 : Math.exp(-since / 60), x = Math.abs(e.deltaX), y = Math.abs(e.deltaY); swiped = e.timeStamp;
      across = across * keep + x; along = along * keep + y;
      sideways = !e.ctrlKey && (keep && sideways ? across * 1.6 > along : across > along * (keep ? 1.3 : 1));
      if (sideways) { e.preventDefault(); e.stopPropagation(); this.look(e.deltaX * 0.3); }
      else if (this.followId || this.guide) { e.preventDefault(); this.zoomBy(-e.deltaY * 0.0035); }
    };
    // Safari on a Mac also reports twisting and pinching on a trackpad. On touch screens the fingers themselves are followed instead.
    type Twist = Event & { rotation: number; scale: number }; let twist = { rotation: 0, scale: 1 };
    const twisting = (e: Event) => {
      e.preventDefault(); if (down.size) return;
      const { rotation, scale } = e as Twist, by = Math.log2(scale / twist.scale);
      if (e.type === "gesturechange") { this.look(twist.rotation - rotation); if (this.followId || this.guide) this.zoomBy(by); else this.map.jumpTo({ zoom: this.map.getZoom() + by }); }
      twist = { rotation, scale };
    };
    for (const kind of ["gesturestart", "gesturechange"]) canvas.addEventListener(kind, twisting, { passive: false });
    canvas.addEventListener("pointerdown", start); addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    this.stopWatching = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
  }

  /** For checks: how far every train is from the centre of its own line, in metres. */
  audit() {
    return [...this.trains.values()].map((t) => { const at = this.where(t); return { station: t.report.nextStation, id: t.id, s: t.s, x: at.x, y: at.y, v: t.v, gap: t.goal - t.s, off: projectOnTrack(t.pattern, at.x, at.y, Math.max(0, t.s - 50), t.s + 50).off }; });
  }
  /** For checks: pairs of trains drawn inside each other. */
  overlaps() { return queues([...this.trains.values()]).filter((q) => q.room < -12.5).map((q) => `${q.behind.id} in ${q.ahead.id} by ${Math.round(-q.room - 12)} m`); }
  destroy() { cancelAnimationFrame(this.raf); this.stopReset(); this.followId = null; this.guide = null; this.stopWatching(); this.map.remove(); }
}
