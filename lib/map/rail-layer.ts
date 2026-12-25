// Draws tracks, stations and trains straight into the map's own 3D scene, sharing its depth
// buffer, so trains pass behind buildings. Everything here is a handful of draw calls:
// the per-frame cost is uploading about 40 KB of train positions.
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapView } from "maplibre-gl";
import type { CityLight } from "./city-layer";
import { program } from "./gl";
import { LIGHT } from "./light";
import { METRE, ORIGIN_MERC } from "../geo";
import { LINES } from "../lines";
import { type Network, type Pattern, type TrackPoint, trackPoint } from "../network";
import { CAR, middle } from "../motion";
import type { LineId } from "../types";

export type DrawnTrain = { pattern: Pattern; line: LineId; s: number; alpha: number; selected: boolean };

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const CAR_W = 4.1, CAR_H = 5; // wider and taller than life (3 x 3.7 m), so trains stand out
const LANE = 2.3, OUTER_LANE = 6.6; // metres from the centre line to each track
const MAX_CARS = 2600, FLOATS = 16;

const RIBBON_VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 a_pos; layout(location=1) in vec2 a_right; layout(location=2) in vec4 a_lane; layout(location=3) in vec3 a_color;
layout(location=4) in vec2 a_more;
uniform mat4 u_m; uniform float u_s; uniform float u_close; uniform int u_part;
out vec3 v_p; out vec3 v_color; out float v_under; out float v_along; out float v_edge; out float v_lat; out float v_wide;
void main(){
  float side=a_lane.x, slot=a_lane.y, count=a_lane.z, half_=mix(4.8,9.2,a_lane.w);
  float w=min(half_*mix(1.56,.5+.13*count,u_close)/count,7.2), lateral, z=a_pos.z;
  if(u_part==0){ lateral=side*half_; }                       // steel deck
  else if(u_part==1){ lateral=slot*w+side*w*.5; z+=.35; }    // colour stripe
  else if(u_part==2){ lateral=side*half_*1.05; z=0.; }       // shadow on the street
  else { lateral=(u_part==3?-1.:1.)*half_; z-=side>0.?1.7:0.; } // deck edge
  vec2 p=a_pos.xy+a_right*lateral*u_s;
  if(u_part==2) p+=vec2(.57,.74)*a_pos.z;
  v_p=vec3(p,z); gl_Position=u_m*vec4(p,z,1.);
  v_color=a_color; v_under=a_more.x; v_along=a_more.y; v_edge=side; v_lat=lateral; v_wide=a_lane.w;
}`;
const RIBBON_FS = `#version 300 es
precision highp float; precision highp int;
in vec3 v_p; in vec3 v_color; in float v_under; in float v_along; in float v_edge; in float v_lat; in float v_wide;
uniform int u_part; uniform float u_s; uniform float u_mpp; uniform float u_alpha; uniform float u_dash; out vec4 o;
${LIGHT}
// Two rails and the sleepers under them, fading out before they get too fine to draw cleanly.
vec2 rails(){
  float x=abs(v_lat), d=abs(x-2.3); if(v_wide>.5) d=min(d,abs(x-6.6));
  float soft=max(.05,u_mpp*.7), rail=1.-smoothstep(.09,.09+soft,abs(d-.72));
  float tie=step(d,1.25)*step(fract(v_along/1.5),.42);
  return vec2(rail*(1.-smoothstep(.45,1.1,u_mpp)),tie*(1.-smoothstep(.18,.4,u_mpp)))*step(u_s,1.01);
}
void main(){
  vec3 c; float a=u_alpha;
  if(u_part==1){
    c=v_color;
    if(v_under>.5){ if(fract(v_along/u_dash)>.6) discard; a*=.62; }
    else c=mix(c,vec3(.86,.89,.9),rails().x*.8);
  } else {
    if(v_under>.5) discard;
    if(u_part==0){ c=vec3(.27,.32,.35); vec2 r=rails(); c=mix(c,vec3(.36,.36,.35),r.y); c=mix(c,vec3(.78,.82,.83),r.x); }
    else if(u_part==2){ c=vec3(.16,.24,.28); a*=.2; }
    else c=vec3(.19,.23,.26);
  }
  if(u_fx>.5&&v_under<.5&&u_part!=2){
    vec3 n=u_part>2?vec3(0.):vec3(0.,0.,1.), v=normalize(u_eye-v_p);
    c*=mix(u_part==1?.8:.64,1.,sunlit(v_p,vec3(0.,0.,1.)))*mix(1.,open(v_p,vec3(0.,0.,1.)),u_part==1?.2:.55);
    if(u_part==1) c+=vec3(.8,.9,1.)*rim(n,v)*.1;
    c=mix(c,fogged(c,v_p),u_part==1?.4:1.);              // line colours stay strong through the fog
  }
  o=vec4(c*a,a);
}`;

const BOX_VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 a_v; layout(location=1) in vec3 a_n;
layout(location=2) in vec4 i_pos; layout(location=3) in vec4 i_size; layout(location=4) in vec4 i_color; layout(location=5) in vec4 i_kind;
uniform mat4 u_m; out vec3 v_p; out vec3 v_n; out vec3 v_w; out vec4 v_color; out vec4 v_kind; out vec3 v_size; out vec3 v_at;
void main(){
  vec2 d=vec2(cos(i_pos.w),sin(i_pos.w));
  vec3 q=a_v*i_size.xyz;
  vec3 w=vec3(i_pos.xy+d*q.x+vec2(-d.y,d.x)*q.y,i_pos.z+q.z);
  v_at=w; gl_Position=u_m*vec4(w,1.);
  v_p=a_v; v_n=a_n; v_w=vec3(d*a_n.x+vec2(-d.y,d.x)*a_n.y,a_n.z); v_color=i_color; v_kind=i_kind; v_size=i_size.xyz;
}`;
// kind.x: 0 train, 1 plain box. kind.y: 1 front car, -1 rear car. kind.z: metres per pixel. kind.w: selected.
const BOX_FS = `#version 300 es
precision highp float; precision highp int;
in vec3 v_p; in vec3 v_n; in vec3 v_w; in vec4 v_color; in vec4 v_kind; in vec3 v_size; in vec3 v_at; uniform float u_alpha; uniform int u_ghost; out vec4 o;
${LIGHT}
void main(){
  if(u_ghost==1&&v_n.z<.5) discard;
  vec3 n=normalize(v_w), v=normalize(u_eye-v_at); float glow=0., shine=.12;
  if(v_kind.x<.5&&abs(v_n.y)>.5&&u_fx>.5){               // ribbed steel below the windows
    float ribs=(texture(u_tex,vec3(v_p.x*2.,v_p.z*2.,1.)).y*2.-1.)*(1.-smoothstep(.3,.42,v_p.z)); n=normalize(n+vec3(0.,0.,ribs*.5)); shine=.4;
  }
  float s=dot(n,SUN), up=1., sky=1., light=.72+.28*max(0.,s);
  vec3 c=v_color.rgb; float a=v_color.a*u_alpha;
  if(v_kind.x<.5){
    float detail=smoothstep(.5,.16,v_kind.z);
    if(v_n.z>.5){                                   // roof: white rim, bright line colour down the middle
      float rim=max(v_kind.z*1.7,.42), d=(.5-abs(v_p.y))*v_size.y;
      c=mix(mix(v_color.rgb,vec3(1.),.1),vec3(1.),1.-smoothstep(rim*.75,rim*1.25,d));
      float unit=step(abs(v_p.x+.02),.17)*step(abs(v_p.y),.24);
      c=mix(c,c*.8+.06,unit*detail);
    } else if(abs(v_n.y)>.5){                       // sides: line colour, a cream stripe and lit windows
      float h=v_p.z, band=step(.44,h)*step(h,.8);
      float pane=step(.14,fract(v_p.x*6.+.5));
      c=mix(v_color.rgb,vec3(1.,.97,.9),step(.27,h)*step(h,.4));
      c=mix(c,vec3(.1,.15,.2),band);
      c=mix(c,vec3(1.,.84,.45),band*mix(.6,pane*step(.49,h)*step(h,.75),detail)); glow=band*.8; shine*=1.-band;
    } else {                                        // ends: windscreen, yellow bumper, head or tail lights
      c=mix(v_color.rgb,vec3(.13,.2,.25),step(.42,v_p.z)*step(v_p.z,.84)*step(abs(v_p.y),.38));
      c=mix(c,vec3(1.,.8,.1),step(v_p.z,.13));
      float lamp=step(abs(abs(v_p.y)-.32),.09)*step(abs(v_p.z-.24),.07);
      if(v_n.x*v_kind.y>.5) c=mix(c,v_kind.y>0.?vec3(1.,.97,.8):vec3(.95,.12,.1),lamp), light=mix(light,1.,lamp);
    }
    if(v_kind.w>.5) c=mix(c,vec3(1.),.12);
  }
  if(u_fx>.5&&u_ghost==0){
    up=sunlit(v_at,normalize(v_w)); sky=open(v_at,normalize(v_w));
    vec3 l=vec3(.74,.77,.81)*mix(1.,sky,.6)+vec3(.36,.33,.28)*clamp((s+.15)/1.15,0.,1.)*up;
    if(v_kind.x>.5) l+=vec3(1.,.8,.55)*max(0.,-s)*.22;    // sun coming through the platform roofs
    c=c*mix(l,vec3(1.),max(glow,light>.995?1.:0.));
    c+=vec3(1.,.96,.88)*pow(max(0.,dot(reflect(-v,n),SUN)),24.)*shine*up+vec3(.8,.9,1.)*rim(normalize(v_w),v)*.3*sky;
    c=mix(c,fogged(c,v_at),v_kind.x<.5?.4:1.); light=1.;
  }
  o=vec4(c*light*a,a);
}`;

const DOT_VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec2 a_q; layout(location=1) in vec3 i_pos; layout(location=2) in vec4 i_dot;
uniform mat4 u_m; uniform vec2 u_view; uniform float u_r; uniform float u_mpp;
out vec2 v_q; out vec4 v_dot; out float v_px;
void main(){
  v_px=u_r*i_dot.x+3.; v_q=a_q*v_px; v_dot=i_dot;
  vec4 c=u_m*vec4(i_pos.xy,i_pos.z+1.5,1.);
  c.xy+=a_q*v_px*2./u_view*c.w; c.z-=c.w*.0006; gl_Position=c;
}`;
// dot.y: 0 plain, 1 one of your trip's stations. dot.z: selected
const DOT_FS = `#version 300 es
precision highp float; precision highp int;
in vec2 v_q; in vec4 v_dot; in float v_px; uniform float u_alpha; uniform float u_dpr; out vec4 o;
void main(){
  float r=v_px-3., d=length(v_q), e=.7/u_dpr;
  float body=1.-smoothstep(r-e,r+e,d), core=1.-smoothstep(r*.66-e,r*.66+e,d);
  vec3 ink=vec3(.075,.13,.16), inner=v_dot.y>.5?vec3(.78,.06,.18):vec3(1.);
  vec3 c=mix(ink,inner,core);
  if(v_dot.y>.5) c=mix(c,vec3(1.),1.-smoothstep(r*.24-e,r*.24+e,d));
  float halo=v_dot.z*(1.-smoothstep(r+1.8,r+2.8,d))*.9;
  float a=max(body,halo); c=mix(vec3(.78,.06,.18),c,body);
  a*=u_alpha; if(a<.01) discard; o=vec4(c*a,a);
}`;

export class RailLayer implements CustomLayerInterface {
  id = "rails"; type = "custom" as const; renderingMode = "3d" as const;
  trains: DrawnTrain[] = [];
  flat = false;
  /** Called at the start of every drawn frame, so trains move exactly when the picture does. */
  beforeFrame: (now: number) => void = () => {};
  private map!: MapView;
  private gl!: WebGL2RenderingContext;
  private ribbon!: ReturnType<typeof program>; private box!: ReturnType<typeof program>; private dot!: ReturnType<typeof program>;
  private ribbonVao!: WebGLVertexArrayObject; private ribbonCount = 0;
  private carVao!: WebGLVertexArrayObject; private carBuf!: WebGLBuffer; private carData = new Float32Array(MAX_CARS * FLOATS); private cars = 0;
  private fixVao!: WebGLVertexArrayObject; private fixCount = 0;
  private dotVao!: WebGLVertexArrayObject; private dotBuf!: WebGLBuffer; private dotData: Float32Array;
  private m = new Float64Array(16); private mf = new Float32Array(16);
  private a = {} as TrackPoint; private b = {} as TrackPoint;

  constructor(private net: Network, private light: CityLight) {
    this.dotData = new Float32Array(net.stations.length * 7);
    net.stations.forEach((s, i) => this.dotData.set([s.x, s.y, s.z, s.lines.length > 1 ? 1.25 : 1, 0, 0, 0], i * 7));
  }

  markStations(trip: string[], selected: string | null) {
    this.net.stations.forEach((s, i) => { this.dotData[i * 7 + 4] = trip.includes(s.id) ? 1 : 0; this.dotData[i * 7 + 5] = s.id === selected ? 1 : 0; });
    if (this.gl && !this.broken && !this.gl.isContextLost()) { this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.dotBuf); this.gl.bufferData(this.gl.ARRAY_BUFFER, this.dotData, this.gl.DYNAMIC_DRAW); this.map.triggerRepaint(); }
  }

  /** Set when this device can't do our drawing. Trains still move and can be tapped; simple shapes are drawn instead. */
  broken = false;
  onBroken: () => void = () => {};
  private fail(e: unknown) { if (this.broken) return; this.broken = true; console.warn("[map] simple lines instead:", e instanceof Error ? e.message : e); this.light.fail(e); this.onBroken(); }
  onAdd(map: MapView, gl: WebGL2RenderingContext) {
    this.map = map; this.gl = gl; this.broken = false; this.light.setup(map, gl);
    try { this.build(gl); } catch (e) { this.fail(e); }
  }
  private build(gl: WebGL2RenderingContext) {
    this.ribbon = program(gl, RIBBON_VS, RIBBON_FS); this.box = program(gl, BOX_VS, BOX_FS); this.dot = program(gl, DOT_VS, DOT_FS);
    const attr = (i: number, size: number, stride: number, at: number, per = 0) => {
      gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride * 4, at * 4); gl.vertexAttribDivisor(i, per);
    };
    const upload = (data: Float32Array | Uint32Array, target: number = gl.ARRAY_BUFFER, usage: number = gl.STATIC_DRAW) => { const b = gl.createBuffer()!; gl.bindBuffer(target, b); gl.bufferData(target, data, usage); return b; };

    // --- tracks: one long strip of quads per line, skipping stretches already painted by the same line
    const v: number[] = [], idx: number[] = [];
    for (const p of this.net.patterns) {
      const c = rgb(LINES[p.line].color);
      let prev = -1;
      for (let i = 0; i < p.n; i++) {
        const keep = !p.dup[i] || (i > 0 && !p.dup[i - 1]) || (i < p.n - 1 && !p.dup[i + 1]);
        if (!keep) { prev = -1; continue; }
        const i0 = Math.max(0, i - 1), i1 = Math.min(p.n - 1, i + 1), dx = p.x[i1] - p.x[i0], dy = p.y[i1] - p.y[i0], l = Math.hypot(dx, dy) || 1;
        const at = v.length / 14;
        for (const side of [-1, 1]) v.push(p.x[i], p.y[i], Math.max(0.2, p.z[i]), dy / l, -dx / l, side, p.slot[i], p.count[i], p.wide[i], ...c, p.under[i], i * p.step);
        if (prev >= 0) idx.push(prev, prev + 1, at, at, prev + 1, at + 1);
        prev = at;
      }
    }
    this.ribbonCount = idx.length;
    this.ribbonVao = gl.createVertexArray()!; gl.bindVertexArray(this.ribbonVao);
    upload(new Float32Array(v)); attr(0, 3, 14, 0); attr(1, 2, 14, 3); attr(2, 4, 14, 5); attr(3, 3, 14, 9); attr(4, 2, 14, 12);
    upload(new Uint32Array(idx), gl.ELEMENT_ARRAY_BUFFER);

    // --- one box, reused for train cars, station platforms and the steel columns
    const box: number[] = [];
    for (const [n, u, w] of [[[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]]])
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
        const q = [0, 1, 2].map((k) => (n[k] + u[k] * a + w[k] * b) / 2);
        box.push(q[0], q[1], q[2] + 0.5, ...n);
      }
    const boxBuf = upload(new Float32Array(box));
    const boxVao = (buffer: () => WebGLBuffer) => {
      const vao = gl.createVertexArray()!; gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, boxBuf); attr(0, 3, 6, 0); attr(1, 3, 6, 3);
      const b = buffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      for (let k = 0; k < 4; k++) attr(2 + k, 4, FLOATS, k * 4, 1);
      return { vao, b };
    };
    const cars = boxVao(() => upload(this.carData, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW)); this.carVao = cars.vao; this.carBuf = cars.b;

    const fixed: number[] = [];
    for (const p of this.net.patterns) for (let i = 2; i < p.n - 1; i += 3) {
      if (!p.lead[i] || p.dup[i] || p.z[i] < 4) continue;
      const ang = Math.atan2(p.y[i + 1] - p.y[i - 1], p.x[i + 1] - p.x[i - 1]), half = 3.6 + 4.4 * p.wide[i];
      for (const side of [-1, 1]) fixed.push(p.x[i] - Math.sin(ang) * half * side, p.y[i] + Math.cos(ang) * half * side, 0, ang, 0.6, 0.6, p.z[i] - 0.5, 0, 0.3, 0.35, 0.38, 1, 1, 0, 0, 0);
    }
    for (const s of this.net.stations) if (!s.under) for (const side of [-1, 1]) {
      const off = 4.8 + 4.4 * s.wide + 1.9, x = s.x - Math.sin(s.a) * off * side, y = s.y + Math.cos(s.a) * off * side;
      fixed.push(x, y, s.z - 0.4, s.a, 125, 3.4, 1.5, 0, 0.86, 0.85, 0.81, 1, 1, 0, 0, 0);     // platform
      fixed.push(x, y, s.z + 5.4, s.a, 74, 3.8, 0.35, 0, 0.36, 0.5, 0.5, 1, 1, 0, 0, 0);       // canopy
      for (const k of [-30, -10, 10, 30]) fixed.push(x + Math.cos(s.a) * k, y + Math.sin(s.a) * k, s.z + 1, s.a, 0.35, 0.35, 4.5, 0, 0.3, 0.38, 0.4, 1, 1, 0, 0, 0);
    }
    this.fixCount = fixed.length / FLOATS;
    this.fixVao = boxVao(() => upload(new Float32Array(fixed))).vao;

    // --- station dots, always the same size on screen
    this.dotVao = gl.createVertexArray()!; gl.bindVertexArray(this.dotVao);
    upload(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])); attr(0, 2, 2, 0);
    this.dotBuf = upload(this.dotData, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); attr(1, 3, 7, 0, 1); attr(2, 4, 7, 3, 1);
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  /** How much to exaggerate widths so tracks and trains stay visible when zoomed out. */
  scales() {
    const mpp = 40075016.686 * Math.cos((41.88 * Math.PI) / 180) / (512 * 2 ** this.map.getZoom());
    return { mpp, track: Math.max(1, (mpp * 4) / 4.8), wide: Math.max(1, (mpp * 10.5) / CAR_W), length: Math.max(1, (mpp * 25) / 118) };
  }

  /** Centre of a train in model metres, after the sideways shift onto its own track. */
  trainPoint(t: DrawnTrain, s: number, track: number, out: TrackPoint) {
    trackPoint(t.pattern, s, out);
    const lane = (t.line === "Red" ? LANE : LANE + (OUTER_LANE - LANE) * out.wide) * track;
    out.x += out.dy * lane; out.y -= out.dx * lane; // trains keep right
    return out;
  }

  private layCars() {
    const { mpp, track, wide, length } = this.scales(), d = this.carData;
    let n = 0;
    for (const t of this.trains) {
      const full = LINES[t.line].cars, total = Math.max(full * CAR, 5 * CAR * length);
      const cars = Math.max(2, Math.min(full, Math.round(total / (CAR * Math.max(1, wide * 0.55))))), pitch = total / cars, c = rgbOf[t.line];
      const mid = Math.max(total / 2, Math.min(t.pattern.len - total / 2, middle(t))); // whole train stays on the line at the ends
      for (let k = 0; k < cars && n < MAX_CARS; k++) {
        const s = mid + total / 2 - (k + 0.5) * pitch, half = pitch * 0.34;
        const a = this.trainPoint(t, s - half, track, this.a), b = this.trainPoint(t, s + half, track, this.b);
        const o = n++ * FLOATS;
        d[o] = (a.x + b.x) / 2; d[o + 1] = (a.y + b.y) / 2; d[o + 2] = (a.z + b.z) / 2 + 0.6; d[o + 3] = Math.atan2(b.y - a.y, b.x - a.x);
        d[o + 4] = pitch * (length > 1.4 ? 1.02 : 0.95); d[o + 5] = CAR_W * wide * (t.selected ? 1.18 : 1); d[o + 6] = CAR_H * Math.max(1, wide * 0.55); d[o + 7] = 0;
        d[o + 8] = c[0]; d[o + 9] = c[1]; d[o + 10] = c[2]; d[o + 11] = t.alpha;
        d[o + 12] = 0; d[o + 13] = k === 0 ? 1 : k === cars - 1 ? -1 : 0; d[o + 14] = mpp; d[o + 15] = t.selected ? 1 : 0;
      }
    }
    this.cars = n;
  }

  /** Runs before anything is on screen: moves the trains, then draws what the light needs to know. */
  prerender(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    this.beforeFrame(performance.now());
    this.layCars();
    // Model metres -> map projection, multiplied in double precision so nothing shimmers up close.
    const M = args.defaultProjectionData.mainMatrix as ArrayLike<number>, m = this.m, k = METRE, { x: ox, y: oy } = ORIGIN_MERC;
    for (let r = 0; r < 4; r++) {
      m[r] = M[r] * k; m[4 + r] = -M[4 + r] * k; m[8 + r] = M[8 + r] * k;
      m[12 + r] = M[r] * ox + M[4 + r] * oy + M[12 + r];
    }
    this.mf.set(m);
    if (this.broken) return;
    try { this.lightUp(gl); } catch (e) { this.fail(e); }
  }
  private lightUp(gl: WebGL2RenderingContext) {
    const m = this.m;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.carBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.carData, 0, this.cars * FLOATS);
    if (this.flat) return;
    const { mpp, track } = this.scales(), zoom = this.map.getZoom();
    this.light.prepare(m, this.mf, mpp, zoom, (kind, matrix) => {
      const boxes = (vao: WebGLVertexArrayObject, n: number) => { gl.useProgram(this.box.p); this.light.bind(this.box, false); gl.uniformMatrix4fv(this.box.u.u_m, false, matrix); gl.uniform1f(this.box.u.u_alpha, 1); gl.uniform1i(this.box.u.u_ghost, 0); gl.bindVertexArray(vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, n); };
      if (kind !== "cars") {
        gl.useProgram(this.ribbon.p); this.light.bind(this.ribbon, false); gl.bindVertexArray(this.ribbonVao); gl.uniformMatrix4fv(this.ribbon.u.u_m, false, matrix);
        gl.uniform1f(this.ribbon.u.u_s, track); gl.uniform1f(this.ribbon.u.u_mpp, mpp); gl.uniform1f(this.ribbon.u.u_close, 1); gl.uniform1f(this.ribbon.u.u_dash, 24); gl.uniform1f(this.ribbon.u.u_alpha, 1);
        gl.uniform1i(this.ribbon.u.u_part, 0); gl.drawElements(gl.TRIANGLES, this.ribbonCount, gl.UNSIGNED_INT, 0);
        if (zoom > 14.4) boxes(this.fixVao, this.fixCount);
      }
      if (kind !== "shadow") boxes(this.carVao, this.cars);
    });
  }

  render(gl: WebGL2RenderingContext) { if (!this.broken) try { this.paint(gl); } catch (e) { this.fail(e); } }
  private paint(gl: WebGL2RenderingContext) {
    const { mpp, track } = this.scales(), zoom = this.map.getZoom(), lit = this.light.on && this.light.ready && !this.flat;

    gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.DEPTH_TEST);
    const ribbon = (part: number, alpha: number) => { gl.uniform1i(this.ribbon.u.u_part, part); gl.uniform1f(this.ribbon.u.u_alpha, alpha); gl.drawElements(gl.TRIANGLES, this.ribbonCount, gl.UNSIGNED_INT, 0); };
    const useRibbon = () => {
      gl.useProgram(this.ribbon.p); this.light.bind(this.ribbon, lit); gl.bindVertexArray(this.ribbonVao);
      gl.uniformMatrix4fv(this.ribbon.u.u_m, false, this.mf); gl.uniform1f(this.ribbon.u.u_s, track); gl.uniform1f(this.ribbon.u.u_mpp, mpp);
      gl.uniform1f(this.ribbon.u.u_close, this.flat ? 0 : Math.max(0, Math.min(1, (1.1 - mpp) / 0.6))); // slimmer stripes once the rails show
      gl.uniform1f(this.ribbon.u.u_dash, 24 * 2 ** Math.round(Math.log2(Math.max(1, mpp / 1.6))));
    };
    const useBox = (alpha: number, ghost = false) => { gl.useProgram(this.box.p); this.light.bind(this.box, lit); gl.uniformMatrix4fv(this.box.u.u_m, false, this.mf); gl.uniform1f(this.box.u.u_alpha, alpha); gl.uniform1i(this.box.u.u_ghost, ghost ? 1 : 0); };
    const drawCars = () => { gl.bindVertexArray(this.carVao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, this.cars); };
    const drawDots = (alpha: number) => {
      gl.useProgram(this.dot.p); gl.bindVertexArray(this.dotVao); gl.uniformMatrix4fv(this.dot.u.u_m, false, this.mf);
      const cv = this.map.getCanvas(); gl.uniform2f(this.dot.u.u_view, cv.clientWidth, cv.clientHeight);
      gl.uniform1f(this.dot.u.u_dpr, cv.width / cv.clientWidth); gl.uniform1f(this.dot.u.u_alpha, alpha);
      gl.uniform1f(this.dot.u.u_r, Math.max(1.8, Math.min(6.5, 1.8 + (zoom - 10) * 0.95)));
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.net.stations.length);
    };
    // 1. Anything hidden behind a building shows through it faintly, so you never lose a train.
    if (!this.flat && zoom > 13) {
      gl.depthMask(false); gl.depthFunc(gl.GREATER);
      useRibbon(); ribbon(1, 0.72);
      useBox(0.95, true); drawCars();
      drawDots(0.8);
    }
    // 2. The real thing.
    gl.depthMask(false); gl.depthFunc(gl.LEQUAL);
    useRibbon();
    if (zoom > 13.4 && !this.flat && !lit) ribbon(2, 1);
    gl.depthMask(true);
    if (zoom > 14.2 && !this.flat) { ribbon(3, 1); ribbon(4, 1); }
    ribbon(0, 1);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -4); ribbon(1, 1); gl.disable(gl.POLYGON_OFFSET_FILL);
    if (zoom > 14.4 && !this.flat) { useBox(1); gl.bindVertexArray(this.fixVao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, this.fixCount); }
    gl.depthMask(false); drawDots(1); gl.depthMask(true);
    useBox(1); drawCars();
    gl.bindVertexArray(null);
  }

  /** Model position to screen pixels, for taps. */
  project(x: number, y: number, z: number): [number, number] | null {
    const m = this.m, w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 0) return null;
    const cv = this.map.getCanvas();
    return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * 0.5 * cv.clientWidth, (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5 * cv.clientHeight];
  }
}
const rgbOf = Object.fromEntries(Object.entries(LINES).map(([k, v]) => [k, rgb(v.color)])) as Record<LineId, number[]>;
