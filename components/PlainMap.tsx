"use client";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent, type Ref } from "react";
import { LINES } from "@/lib/lines";
import { onPath, type Path, pieces } from "@/lib/journey";
import { FADED, stretches } from "@/lib/map/plain";
import { courseAt, placeReport } from "@/lib/motion";
import { trackPoint, type Network, type TrackPoint } from "@/lib/network";
import type { Snapshot } from "@/lib/types";

export type PlainHandle = { zoomBy(d: number): void; home(): void; /** Fits these points in view. */ show(points: [number, number][]): void };
type View = { x: number; y: number; /** Metres per pixel. */ m: number };
type Spot = { x: number; y: number };

/** A simple drawing of the 'L' for browsers that can't draw the 3D map. Drag to move, scroll or pinch to zoom, tap a station. */
export default function PlainMap({ net, snap, trip, path: mine, calls, walk, here, center, left, onStation, onTrain, ref }: {
  net: Network; snap: Snapshot | null; /** Stations to point out. */ trip: string[]; /** The stretch you'll ride, or null: the rest fades. */ path: Path[] | null; /** The stations it calls at. */ calls: string[]; walk: [number, number][][]; here: Spot | null; /** The station to look at. */ center: string | null;
  /** Pixels covered by the panel: on the left, or 0 when it is at the bottom. */ left: number; onStation(id: string): void; onTrain(id: string): void; ref?: Ref<PlainHandle>;
}) {
  const box = useRef<SVGSVGElement>(null), [size, setSize] = useState({ w: 390, h: 760 }), [view, setView] = useState<View>({ x: 0, y: 0, m: 9 });
  const lines = useMemo(() => stretches(net, 4), [net]);
  const zoom = (k: number, at?: [number, number]) => setView((v) => {
    const m = Math.max(1.2, Math.min(70, v.m * k)), dx = at ? at[0] - size.w / 2 : 0, dy = at ? at[1] - size.h / 2 : 0;
    return { m, x: v.x + dx * (v.m - m), y: v.y - dy * (v.m - m) };
  });
  const look = (id: string | null) => {
    const s = id ? net.stations[net.byId.get(id)!] : null, m = 7;
    setView({ m, x: (s?.x ?? 0) - (left / 2) * m, y: (s?.y ?? 0) - (left ? 0 : size.h * 0.2) * m }); // in the part the panel leaves free
  };
  useImperativeHandle(ref, () => ({ zoomBy: (d) => zoom(2 ** -d), home: () => look(center), show: (pts) => {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), h = left ? size.h : size.h * 0.4;
    const m = Math.max(2, Math.min(70, Math.max((x1 - x0) / (size.w - left - 120), (y1 - y0) / Math.max(120, h - 100))));
    setView({ m, x: (x0 + x1) / 2 - (left / 2) * m, y: (y0 + y1) / 2 - (left ? 0 : size.h * 0.2) * m });
  } }));
  useEffect(() => {
    const el = box.current!, fit = () => setSize({ w: el.clientWidth || 390, h: el.clientHeight || 760 }), o = new ResizeObserver(fit); fit(); o.observe(el);
    const wheel = (e: WheelEvent) => { e.preventDefault(); wheelTo.current(e); }; el.addEventListener("wheel", wheel, { passive: false });
    return () => { o.disconnect(); el.removeEventListener("wheel", wheel); };
  }, []);
  const wheelTo = useRef((_: WheelEvent) => {}); useEffect(() => { wheelTo.current = (e) => zoom(2 ** (e.deltaY * 0.003), [e.clientX, e.clientY]); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { look(center); }, [center, left, size.h]);

  const down = useRef(new Map<number, [number, number]>()), moved = useRef(0);
  const onMove = (e: PointerEvent) => {
    const was = down.current.get(e.pointerId); if (!was) return;
    const other = [...down.current].find(([id]) => id !== e.pointerId)?.[1], to: [number, number] = [e.clientX, e.clientY];
    moved.current += Math.hypot(to[0] - was[0], to[1] - was[1]);
    if (other) zoom(Math.max(1, Math.hypot(was[0] - other[0], was[1] - other[1])) / Math.max(1, Math.hypot(to[0] - other[0], to[1] - other[1])), other);
    else setView((v) => ({ ...v, x: v.x - (to[0] - was[0]) * v.m, y: v.y + (to[1] - was[1]) * v.m }));
    down.current.set(e.pointerId, to);
  };
  const up = (e: PointerEvent) => { down.current.delete(e.pointerId); };
  const tap = (go: () => void) => () => { if (moved.current < 8) go(); };

  const trains = useMemo(() => { const on = mine && onPath(mine); return (snap?.trains ?? []).flatMap((r) => {
    const c = placeReport(net, r); if (!c) return [];
    const s = courseAt(c, snap!.at), p = trackPoint(c.pattern, s, {} as TrackPoint);
    return [{ id: `${r.line}-${r.run}`, x: p.x, y: p.y, color: !on || on({ pattern: c.pattern, s }) ? LINES[r.line].color : FADED }];
  }); }, [net, snap, mine]);
  const { m } = view, wide = m > 14 ? 2.5 : m > 5 ? 4 : 5.5, X = (x: number) => (x - view.x) / m + size.w / 2, Y = (y: number) => (view.y - y) / m + size.h / 2;
  const path = (pts: [number, number][]) => "M" + pts.map(([x, y]) => `${x.toFixed(1)} ${(-y).toFixed(1)}`).join("L");
  const drawn = useMemo(() => lines.map((l, i) => {
    // Lines that share a track sit side by side.
    const pts = l.points.map(([x, y], k): [number, number] => { const a = l.points[Math.max(0, k - 1)], b = l.points[Math.min(l.points.length - 1, k + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, o = l.lane * wide * m; return [x + ((b[1] - a[1]) / d) * o, y - ((b[0] - a[0]) / d) * o]; });
    return <path key={i} d={path(pts)} stroke={mine ? FADED : l.color} strokeWidth={wide} strokeDasharray={l.under ? `${wide * 2} ${wide}` : undefined} vectorEffect="non-scaling-stroke" />;
  }), [lines, wide, m, mine]);
  const ridden = useMemo(() => (mine ?? []).flatMap((p) => pieces(p, 4)), [mine]), faint = (id: string) => !!mine && !calls.includes(id) && !trip.includes(id);
  const seen = (x: number, y: number) => x > -40 && y > -40 && x < size.w + 40 && y < size.h + 40;
  const stations = net.stations.map((s) => ({ s, x: X(s.x), y: Y(s.y) })).filter((p) => seen(p.x, p.y));
  // Names only where there is room: busiest first, skipping any that would touch another.
  const named: { id: string; name: string; x: number; y: number }[] = [];
  for (const { s, x, y } of [...stations].sort((a, b) => Number(trip.includes(b.s.id)) - Number(trip.includes(a.s.id)) || Number(calls.includes(b.s.id)) - Number(calls.includes(a.s.id)) || b.s.lines.length - a.s.lines.length)) {
    if (named.every((o) => Math.abs(o.y - y) > 15 || (x > o.x ? x - o.x > o.name.length * 7 + 14 : o.x - x > s.name.length * 7 + 14))) named.push({ id: s.id, name: s.name, x, y });
  }
  return (
    <svg ref={box} className="plainmap" aria-hidden="true"
      onPointerDown={(e) => { if (!down.current.size) moved.current = 0; down.current.set(e.pointerId, [e.clientX, e.clientY]); }} onPointerMove={onMove} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}>
      <g transform={`translate(${size.w / 2} ${size.h / 2}) scale(${1 / m}) translate(${-view.x} ${view.y})`} fill="none" strokeLinejoin="round">
        {drawn}
        {ridden.map((l, i) => <path key={`r${i}`} d={path(l.points)} stroke={l.color} strokeWidth={wide * 1.7} strokeDasharray={l.under ? `${wide * 4} ${wide * 1.3}` : undefined} vectorEffect="non-scaling-stroke" />)}
        {walk.map((w, i) => <path key={`w${i}`} d={path(w)} stroke="#0b78b6" strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
      </g>
      {stations.map(({ s, x, y }) => <g key={s.id} className="stop" opacity={faint(s.id) ? 0.45 : 1} onClick={tap(() => onStation(s.id))}><circle cx={x} cy={y} r={16} fill="transparent" /><circle cx={x} cy={y} r={trip.includes(s.id) ? 7 : m > 14 ? 2.5 : 4.5} fill={trip.includes(s.id) ? "#c60c30" : "#fff"} stroke="#1b2b33" strokeWidth={m > 14 ? 1.2 : 2} /></g>)}
      {trains.map((t) => { const x = X(t.x), y = Y(t.y); return seen(x, y) && <rect key={t.id} className="stop" x={x - 7} y={y - 7} width={14} height={14} rx={4} fill={t.color} stroke="#fff" strokeWidth={2} onClick={tap(() => onTrain(t.id))} />; })}
      {named.map((n) => <text key={n.id} opacity={faint(n.id) ? 0.5 : 1} x={n.x + 10} y={n.y + 4}>{n.name}</text>)}
      {here && <circle cx={X(here.x)} cy={Y(here.y)} r={8} fill="#0b78b6" stroke="#fff" strokeWidth={3} />}
    </svg>
  );
}
