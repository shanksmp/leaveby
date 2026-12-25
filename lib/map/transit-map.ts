import { AttributionControl, LngLat, Map as MapView, Marker, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { toLngLat } from "../geo";
import { LINES } from "../lines";
import { better, courseAt, placeReport, type Course, middle, queues, trainLength } from "../motion";
import { projectOnTrack, type Network, type TrackPoint } from "../network";
import type { Snapshot, TrainReport } from "../types";
import { CityLight, type Fx } from "./city-layer";
import { RailLayer, type DrawnTrain } from "./rail-layer";
import { stretches, trainSpot } from "./plain";
import { mapStyle } from "./style";

type Moving = DrawnTrain & { id: string; report: TrainReport; course: Course; v: number; goal: number; seen: number };
export type MapEvents = {
  onTrain(id: string): void; onStation(id: string): void; onEmpty(): void;
  onReady(): void; onLost(id: string): void; onSlow(): void;
  /** The graphics chip stopped (false) or came back (true). */ onPicture(ok: boolean): void;
};
export type Padding = { left: number; right: number; top: number; bottom: number };

const LOOP = { center: [-87.6315, 41.8815] as [number, number], zoom: 14.7, pitch: 60, bearing: -28 };
export const trainId = (t: TrainReport) => `${t.line}-${t.run}`;
const mark = (n: string) => { if (!performance.getEntriesByName(n).length) performance.mark(n); };

export class TransitMap {
  readonly map: MapView;
  private rails: RailLayer; private light = new CityLight(); private startFx: Fx = 2;
  private trains = new Map<string, Moving>();
  private clockSkew = 0; private lastFrame = 0; private lastPaint = 0; private raf = 0;
  private followId: string | null = null; private follow = { zoom: 16.4, blend: 0, bearing: 0, aside: 0, pitch: 63 };
  private spin = { hold: 0, left: 0, v: 0, last: 0 };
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
      minZoom: 9.2, maxZoom: 18.5, maxPitch: 72, pixelRatio: this.ratio, fadeDuration: opt.calm ? 0 : 200,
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
      this.setWalk(this.way);
      if (this.opt.flat) map.setLayoutProperty("buildings", "visibility", "none");
      (map.getSource("stations") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: net.stations.map((s) => ({
          type: "Feature", properties: { name: s.name, rank: 10 - s.lines.length }, geometry: { type: "Point", coordinates: toLngLat(s.x, s.y) },
        })),
      });
      this.plainCity();
      map.once("render", () => { mark("map-tracks"); this.ev.onReady(); });
      map.once("idle", () => mark("map-complete"));
    });
    let gone = 0; // a reset usually takes a moment; if it lasts, show the simple map meanwhile
    map.on("webglcontextlost", () => { clearTimeout(gone); gone = window.setTimeout(() => this.ev.onPicture(false), 3000); this.stopReset = () => clearTimeout(gone); });
    map.on("webglcontextrestored", () => { clearTimeout(gone); this.ev.onPicture(true); });
    map.on("error", (e) => console.warn("[map]", e.error?.message ?? e)); // a missing tile is not worth an alarm
    this.listen(el);
    const tick = (now: number) => { this.raf = requestAnimationFrame(tick); this.turning(now); this.schedule(now); };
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
  }
  private dotsAt = 0;
  private trainDots(now: number) {
    if (!this.rails.broken || now - this.dotsAt < 250) return;
    this.dotsAt = now;
    (this.styled ? (this.map.getSource("trains") as GeoJSONSource | undefined) : undefined)?.setData({ type: "FeatureCollection", features: [...this.trains.values()].map((t) => ({ type: "Feature", properties: { color: LINES[t.line].color }, geometry: { type: "Point", coordinates: toLngLat(...trainSpot(t)) } })) });
  }
  /** False while the graphics chip is resetting: the map library then has no layers to ask about. */
  private get styled() { return !!(this.map as { style?: unknown }).style; }

  /** MapLibre's own buildings are drawn only when ours are not. */
  private plainCity() {
    if (this.styled && this.map.getLayer("buildings")) this.map.setPaintProperty("buildings", "fill-extrusion-opacity", this.light.on && this.light.ready ? 0 : 1);
  }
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
    const steady = this.followId !== null || map.isMoving() || this.spin.v !== 0;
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
    this.rails.trains = [...this.trains.values()]; this.trainDots(frame);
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
    if (!on) { if (was) m.stop(); return; }
    m.stop(); this.flight = null; this.follow = { zoom: innerWidth < 720 ? 16.5 : 17, blend: 0, bearing: m.getBearing(), aside: 0, pitch: 63 };
    this.camera();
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

  // ---------- camera moves ----------
  private flight: { to: { center: [number, number]; zoom: number; pitch?: number; bearing?: number }; until: number } | null = null;
  private go(o: { center: [number, number]; zoom: number; pitch?: number; bearing?: number }) {
    const to = { ...o, padding: this.opt.padding };
    if (this.opt.calm) return void this.map.jumpTo(to);
    this.flight = { to: o, until: performance.now() + 1600 };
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
    this.me.setLngLat(toLngLat(at.x, at.y)).addTo(this.map);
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
  /** Shows the whole walk, from above enough to follow it. */
  toWalk(line: [number, number][]) {
    const all = line.map(([x, y]) => toLngLat(x, y)), lng = all.map((p) => p[0]), lat = all.map((p) => p[1]), p = this.opt.padding;
    const bearing = this.opt.flat ? 0 : this.map.getBearing(), pitch = this.opt.flat ? 0 : 40, edge = innerWidth < 720 ? 45 : 90;
    const free = Math.max(160, innerHeight - p.top - p.bottom), side = Math.min(edge, free / 5);
    // The camera already allows for the panel, so only the margin is asked for here, with more on the right for the buttons.
    this.map.setPadding(p);
    const cam = this.map.cameraForBounds([[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]], { padding: { top: side, bottom: side + 24, left: side, right: side + (innerWidth < 720 ? 50 : 30) }, bearing, pitch, maxZoom: 16.6 });
    if (cam?.center && cam.zoom !== undefined) { const c = LngLat.convert(cam.center); this.go({ center: [c.lng, c.lat], zoom: cam.zoom, pitch, bearing }); }
  }
  zoomBy(d: number) {
    if (this.followId) this.follow.zoom = Math.max(13, Math.min(18, this.follow.zoom + d));
    else this.map.easeTo({ zoom: this.map.getZoom() + d, duration: this.opt.calm ? 0 : 260 });
  }
  // ---------- turning round ----------
  /** Turns the view. On a train it circles the train, and stays at that angle as the track bends. */
  private look(turn: number, tilt = 0) {
    if (this.followId) { const f = this.follow; f.aside += turn; f.bearing += turn; f.pitch = Math.max(25, Math.min(72, f.pitch + tilt)); return; }
    this.flight = null; this.map.jumpTo({ bearing: this.map.getBearing() + turn });
  }
  /** One tap: an eighth of a full turn. -1 left, 1 right. */
  turnBy(way: number) { if (this.opt.calm) this.look(45 * way); else this.spin.left += 45 * way; }
  /** While a turn button is held down; 0 when it is let go. */
  turnHold(way: number) { this.spin.hold = way; if (way) this.spin.left = 0; }
  private turning(now: number) {
    const s = this.spin, dt = Math.min(0.05, (now - s.last) / 1000); s.last = now;
    if (!s.hold && !s.left && !s.v) return;
    const want = s.hold ? s.hold * 70 : Math.max(-170, Math.min(170, s.left * 7));
    s.v += (want - s.v) * Math.min(1, dt * 12);
    let step = s.v * dt;
    if (!s.hold && s.left) { if (Math.abs(s.left) < 0.15 || Math.abs(step) > Math.abs(s.left)) { step = s.left; s.v = 0; } s.left -= step; }
    else if (!s.hold && Math.abs(s.v) < 1) s.v = 0;
    this.look(step);
  }
  setPadding(p: Padding) {
    const was = this.opt.padding; this.opt.padding = p;
    if (was.left === p.left && was.right === p.right && was.top === p.top && was.bottom === p.bottom) return;
    // A panel opening mid-flight must not cancel the flight: aim again, allowing for the panel.
    if (this.flight && performance.now() < this.flight.until && !this.followId) return this.go(this.flight.to);
    if (this.opt.calm || this.followId) this.map.setPadding(p); else this.map.easeTo({ padding: p, duration: 350 });
  }
  setFlat(flat: boolean, move = true) {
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
    const apart = () => { const [a, b] = [...down.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
    const start = (e: PointerEvent) => { this.flight = null; this.spin.left = 0; down.set(e.pointerId, [e.clientX, e.clientY]); };
    const move = (e: PointerEvent) => {
      const from = down.get(e.pointerId);
      if (from && this.followId) { // on a train: one finger looks around it, two fingers zoom
        const was = down.size === 2 ? apart() : 0; down.set(e.pointerId, [e.clientX, e.clientY]);
        if (was) this.zoomBy(Math.log2(Math.max(1, apart()) / Math.max(1, was))); else if (down.size === 1) this.look((from[0] - e.clientX) * 0.35, (from[1] - e.clientY) * 0.25);
      }
      if (!down.size && e.pointerType === "mouse" && e.timeStamp - checked > 90) {
        checked = e.timeStamp; const r = el.getBoundingClientRect();
        canvas.style.cursor = this.pick(e.clientX - r.left, e.clientY - r.top, 16) ? "pointer" : "";
      }
    };
    const up = (e: PointerEvent) => { down.delete(e.pointerId); };
    const wheel = (e: WheelEvent) => { if (this.followId) { e.preventDefault(); this.zoomBy(-e.deltaY * 0.0035); } };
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
  destroy() { cancelAnimationFrame(this.raf); this.stopReset(); this.followId = null; this.stopWatching(); this.map.remove(); }
}
