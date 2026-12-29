// Draws MapLibre's own buildings and water again with our light: soft shadows, ambient occlusion, reflections and fog.
// It reads the shapes MapLibre has already put on the graphics card, so nothing is downloaded or built twice.
// Those are MapLibre internals: if a future version moves them, `ready` stays false and the plain map shows instead.
import type { CustomLayerInterface, Map as MapView } from "maplibre-gl";
import { METRE, ORIGIN_MERC } from "../geo";
import { type Program, comparesDepth, program } from "./gl";
import { LIGHT, SUN, TALL } from "./light";
import { LOW, SINK } from "./style";
import { surfaceTextures } from "./textures";

/** 0: plain map. 1: shadows, occlusion, normal maps, rim light, fog, caustics. 2: also mirror reflections and light shafts. */
export type Fx = 0 | 1 | 2;

const TILE = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec2 a_pos; layout(location=1) in vec4 a_normal; layout(location=2) in float a_height; layout(location=3) in float a_base;
uniform mat4 u_m; uniform vec4 u_tile; uniform float u_grow; uniform float u_cap;`;
const BUILDING_VS = `${TILE}
out vec3 v_p; out vec3 v_n; out vec3 v_uv; out float v_h;
void main(){
  float top=mod(a_normal.x,2.), z=min((top>.5?a_height:a_base)*u_grow,u_cap); // tall buildings are cut down when they would stand between you and the trains
  v_p=vec3(u_tile.x+a_pos.x*u_tile.z,u_tile.y-a_pos.y*u_tile.z,z);
  v_n=normalize(vec3(a_normal.x-top,-a_normal.y,a_normal.z)); v_h=a_height;
  v_uv=vec3(a_normal.w*u_tile.z/9.,z/max(1.,a_height*u_grow)*max(1.,floor(a_height/3.9+.5))*.5,0.); // whole floors, so no window is cut off at the roof
  gl_Position=u_m*vec4(v_p,1.);
}`;
const BUILDING_FS = `#version 300 es
precision highp float; precision highp int;
in vec3 v_p; in vec3 v_n; in vec3 v_uv; in float v_h; uniform int u_part; uniform float u_mpp; out vec4 o;
${LIGHT}
void main(){
  if(u_part==3){ o=vec4(0.); return; } // only finding out what is in front
  if(u_part==1){ o=vec4(sqrt(clamp(v_p.z/${TALL}.,0.,1.)),0.,0.,1.); return; } // height seen from above
  vec3 n=normalize(v_n), v=normalize(u_eye-v_p), base=mix(vec3(.925,.93,.92),vec3(.985,.975,.945),smoothstep(5.,220.,v_h));
  float wall=1.-step(.5,n.z), glass=0.;
  vec4 tex=texture(u_tex,v_uv);
  if(wall>.5){
    vec2 k=tex.xy*2.-1.; glass=tex.a; vec3 along=vec3(-n.y,n.x,0.);
    n=normalize(n+(along*k.x+vec3(0.,0.,1.)*k.y)*.3);
  }
  float up=u_part==2?1.:sunlit(v_p,v_n), sky=u_part==2?1.:open(v_p,v_n), s=dot(n,SUN);
  float lit=clamp((s+.22)/1.22,0.,1.);                                      // light wraps round pale stone
  vec3 warm=vec3(1.,.62,.4)*(1.-smoothstep(0.,.45,abs(s+.02)))*.075;        // and glows a little where it turns away
  float through=pow(max(0.,dot(-v,SUN)),3.)*.16*wall;
  vec3 c=base*(vec3(.66,.69,.725)*(.84+.16*n.z)*sky+vec3(.43,.405,.36)*lit*up)+warm*(.4+.6*up)*sky+vec3(1.,.75,.5)*through*sky;
  glass*=1.-smoothstep(.35,1.3,u_mpp); c=mix(c,c*vec3(.74,.81,.88),glass*.42);
  vec3 r=reflect(-v,n); c+=glass*vec3(.75,.85,.95)*.1*rim(n,v)*sky+glass*up*pow(max(0.,dot(r,SUN)),40.)*.35;
  c+=vec3(.8,.9,1.)*rim(normalize(v_n),v)*.17*sky;                          // Fresnel rim
  o=vec4(u_part==2?c:fogged(c,v_p),1.);
}`;
const WATER_VS = `${TILE}
out vec3 v_p;
void main(){ v_p=vec3(u_tile.x+a_pos.x*u_tile.z,u_tile.y-a_pos.y*u_tile.z,0.); gl_Position=u_m*vec4(v_p,1.); }`;
const WATER_FS = `#version 300 es
precision highp float; precision highp int;
in vec3 v_p; uniform sampler2D u_mirror; uniform vec2 u_view; uniform float u_mpp; uniform float u_has; out vec4 o;
${LIGHT}
void main(){
  vec3 v=normalize(u_eye-v_p); float t=u_time;
  vec2 a=texture(u_tex,vec3(v_p.xy/46.+vec2(t*.016,t*.009),2.)).xy*2.-1., b=texture(u_tex,vec3(v_p.yx/27.+vec2(-t*.013,t*.019),2.)).xy*2.-1.;
  vec3 n=normalize(vec3((a+b)*.12,1.));
  float up=sunlit(v_p,vec3(0.,0.,1.)), fres=.05+.95*pow(1.-max(0.,dot(n,v)),4.);
  vec3 deep=vec3(.42,.61,.68), sky=mix(vec3(.72,.83,.88),vec3(.93,.95,.94),pow(1.-max(0.,v.z),3.));
  vec3 mirror=sky;
  if(u_has>.5){ vec4 m=texture(u_mirror,gl_FragCoord.xy/u_view+n.xy*vec2(.05,.09)); mirror=mix(sky,m.rgb/max(m.a,.001),m.a*.92); }
  vec3 c=mix(deep,mirror,clamp(.42+fres,0.,.88))*mix(.8,1.,up);
  float web=min(texture(u_tex,vec3(v_p.xy/40.+n.xy*.12+vec2(t*.008,-t*.006),2.)).b,texture(u_tex,vec3(v_p.yx/31.+vec2(-t*.007,t*.01),2.)).b+.12);
  c+=vec3(.95,1.,.92)*web*.17*up*(1.-smoothstep(.5,1.9,u_mpp));             // caustics, only where the sun reaches
  c+=vec3(1.,.95,.85)*pow(max(0.,dot(reflect(-v,n),SUN)),90.)*.5*up*(1.-smoothstep(.5,1.6,u_mpp))+vec3(1.,.96,.88)*pow(max(0.,dot(reflect(-v,vec3(0.,0.,1.)),SUN)),14.)*.16*up;
  o=vec4(fogged(c,v_p),1.);
}`;
const GROUND_VS = `#version 300 es
precision highp float; layout(location=0) in vec2 a_pos; uniform mat4 u_m; uniform vec4 u_area; uniform float u_reach; out vec3 v_p;
void main(){ v_p=vec3(u_area.xy+a_pos*u_reach,0.); gl_Position=u_m*vec4(v_p,1.); }`;
const GROUND_FS = `#version 300 es
precision highp float; precision highp int;
in vec3 v_p; out vec4 o;
${LIGHT}
void main(){
  vec3 n=vec3(0.,0.,1.); float shade=1.-(1.-(1.-sunlit(v_p,n))*.36)*open(v_p,n); vec4 f=haze(v_p);
  // Shadow tint first, then fog over it, as one see-through layer.
  o=vec4(vec3(.13,.21,.3)*shade*(1.-f.a)+f.rgb*f.a,1.-(1.-shade)*(1.-f.a));
}`;

type Piece = { vao: WebGLVertexArrayObject; count: number; offset: number };
type Buffer = { buffer?: WebGLBuffer; itemSize: number };
type Bucket = {
  uploaded?: boolean; layoutVertexBuffer?: Buffer; indexBuffer?: { buffer: WebGLBuffer };
  segments: { get(): { vertexOffset: number; primitiveOffset: number; primitiveLength: number }[] };
  programConfigurations: { get(id: string): { binders: Record<string, { paintVertexBuffer?: Buffer; value?: unknown }> } };
};
type Shape = { pieces: Piece[]; tile: [number, number, number, number] };
type Cast = (kind: "shadow" | "cars" | "mirror", matrix: Float32Array) => void;
const SHADOW = 2048, HEIGHTS = 1024;

export class CityLight {
  level: Fx = 2;
  calm = false;
  /** Riding a train: buildings are cut down to a floor or two, so nothing hides it. */
  low: false | "tracks" | "street" = false;
  /** Seen from eye level: the city stands at full height around you. */
  eyes = false;
  private cap = TALL; private capAt = 0;
  /** The 2D view has no height, so no light either. */
  flat = false;
  /** True once MapLibre's shapes were found and drawn: only then is its own drawing of them switched off. */
  ready = false;
  onReady: () => void = () => {};
  private map!: MapView; private gl!: WebGL2RenderingContext;
  private building!: Program; private water!: Program; private ground!: Program;
  private made = new Map<Bucket, { pieces: Piece[]; key: string }>();
  private tex!: WebGLTexture; private shade!: Target; private cars!: Target; private tall!: Target; private mirror: Target | null = null;
  private quad!: WebGLVertexArrayObject;
  private area = new Float32Array([0, 0, 1000, 1]); private sun = new Float32Array(16); private drawn = "";
  private eye = [0, 0, 1000]; private far = 1000; private mpp = 1; private m: Float32Array = new Float32Array(16); private hasMirror = false;
  private buildings: Shape[] = []; private waters: Shape[] = []; private grow = 1; private broken = false;

  get on() { return this.level > 0 && !this.broken && !this.flat; }
  setup(map: MapView, gl: WebGL2RenderingContext) {
    this.map = map; this.gl = gl; this.made.clear(); this.drawn = ""; this.mirror = null; this.broken = this.ready = this.hasMirror = false; // also after a graphics reset
    try {
      this.building = program(gl, BUILDING_VS, BUILDING_FS); this.water = program(gl, WATER_VS, WATER_FS); this.ground = program(gl, GROUND_VS, GROUND_FS);
      this.tex = surfaceTextures(gl);
      this.shade = target(gl, SHADOW, SHADOW, "shadow"); this.cars = target(gl, SHADOW, SHADOW, "shadow"); this.tall = target(gl, HEIGHTS, HEIGHTS, "heights");
      this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    } catch (e) { this.fail(e); }
  }
  fail(e: unknown) { if (!this.broken) console.warn("[map] effects off:", e instanceof Error ? e.message : e); this.broken = true; this.ready = false; this.onReady(); }

  // ---------- shapes from MapLibre ----------
  private collect(layer: string, solid: boolean): Shape[] {
    const manager = (this.map as unknown as { style: { tileManagers: Record<string, { getVisibleCoordinates(): { canonical: { x: number; y: number; z: number } }[]; getTile(c: unknown): { getBucket(l: { id: string }): Bucket | undefined } }> } }).style.tileManagers.city;
    const out: Shape[] = [];
    for (const c of manager.getVisibleCoordinates()) {
      const bucket = manager.getTile(c)?.getBucket({ id: layer });
      if (!bucket?.uploaded || !bucket.layoutVertexBuffer?.buffer) continue;
      let have = this.made.get(bucket);
      if (!have) { have = { pieces: this.build(bucket, layer, solid), key: layer }; this.made.set(bucket, have); }
      const { x, y, z } = c.canonical, n = 2 ** z;
      out.push({ pieces: have.pieces, tile: [(x / n - ORIGIN_MERC.x) / METRE, (ORIGIN_MERC.y - y / n) / METRE, 1 / n / METRE / 8192, 0] });
    }
    return out;
  }
  private build(b: Bucket, layer: string, solid: boolean): Piece[] {
    const gl = this.gl, list: Piece[] = [], paint = b.programConfigurations.get(layer).binders;
    for (const s of b.segments.get()) {
      const vao = gl.createVertexArray()!, lay = b.layoutVertexBuffer!; gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, lay.buffer!);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.SHORT, false, lay.itemSize, s.vertexOffset * lay.itemSize);
      if (solid) {
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.SHORT, false, lay.itemSize, s.vertexOffset * lay.itemSize + 4);
        for (const [at, name] of [[2, "fill-extrusion-height"], [3, "fill-extrusion-base"]] as const) {
          const p = paint[name]?.paintVertexBuffer;
          if (!p?.buffer) throw new Error(`no ${name}`);
          gl.bindBuffer(gl.ARRAY_BUFFER, p.buffer); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 1, gl.FLOAT, false, p.itemSize, s.vertexOffset * p.itemSize);
        }
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.indexBuffer!.buffer);
      list.push({ vao, count: s.primitiveLength * 3, offset: s.primitiveOffset * 6 });
    }
    gl.bindVertexArray(null);
    return list;
  }
  private sweep() { // forget shapes MapLibre has thrown away
    for (const [b, h] of this.made) if (!b.layoutVertexBuffer?.buffer) { for (const p of h.pieces) this.gl.deleteVertexArray(p.vao); this.made.delete(b); }
  }
  private draw(shapes: Shape[], p: Program) {
    const gl = this.gl;
    for (const s of shapes) { gl.uniform4fv(p.u.u_tile, s.tile); for (const q of s.pieces) { gl.bindVertexArray(q.vao); gl.drawElements(gl.TRIANGLES, q.count, gl.UNSIGNED_SHORT, q.offset); } }
  }

  // ---------- before each frame ----------
  /** `m`: model metres to screen. `cast` draws tracks and trains into whatever is bound. */
  prepare(m: Float64Array, mf: Float32Array, mpp: number, zoom: number, cast: Cast) {
    if (!this.on) return;
    const gl = this.gl; this.m = mf; this.mpp = mpp;
    try {
      this.sweep(); this.buildings = zoom >= 13 ? this.collect("buildings", true) : []; this.waters = this.collect("water", false);
    } catch (e) { return this.fail(e); }
    this.grow = Math.max(0, Math.min(1, zoom - 13));
    this.eye = eyeOf(m);
    // The city sinks as you come close, and on a train goes down below the tracks. No building ever reaches up past the camera.
    const t = Math.max(0, Math.min(1, (zoom - SINK[0]) / (SINK[1] - SINK[0]))), tall = Math.log2(Math.max(LOW, Math.min(TALL, this.eye[2] * 0.85)));
    const now = performance.now(), want = this.low === "street" ? 0 : this.low ? Math.log2(LOW) : this.eyes ? Math.log2(TALL) : tall + (Math.log2(LOW) - tall) * t, was = Math.log2(this.cap);
    this.cap = 2 ** (this.calm || !this.capAt ? want : was + (want - was) * Math.min(1, ((now - this.capAt) / 1000) * 3.2)); this.capAt = now;
    const c = this.map.getCenter(), cx = (((180 + c.lng) / 360) - ORIGIN_MERC.x) / METRE;
    const cy = (ORIGIN_MERC.y - (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (c.lat * Math.PI) / 360))) / 360) / METRE;
    this.far = Math.hypot(this.eye[0] - cx, this.eye[1] - cy, this.eye[2]); if (this.eyes) this.far = Math.max(this.far, 900);
    // Shadows cover a square a little ahead of the middle of the picture. It is redrawn only after moving some way.
    const half = 1150 * 2 ** (Math.ceil(Math.log2(this.eyes ? Math.max(mpp, 0.4) : mpp) * 2) / 2), ahead = half * 0.3, dx = cx - this.eye[0], dy = cy - this.eye[1], l = Math.hypot(dx, dy) || 1;
    const x = cx + (l > 1 ? (dx / l) * ahead : 0), y = cy + (l > 1 ? (dy / l) * ahead : 0);
    const key = [half, this.grow.toFixed(2), Math.round(Math.log2(this.cap) * 5), Math.round(zoom * 3), this.level, this.buildings.map((s) => s.tile.join()).join(";")].join("|");
    const moved = Math.max(Math.abs(x - this.area[0]), Math.abs(y - this.area[1])) > half * 0.14;
    gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST); gl.disable(gl.SCISSOR_TEST); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.colorMask(true, true, true, true); gl.depthRange(0, 1);
    if (key !== this.drawn || moved) {
      this.drawn = key; this.area.set([x, y, half, (half * 2) / SHADOW]); this.sun = sunView(x, y, half);
      this.into(this.shade); this.solid(this.sun, 1); cast("shadow", this.sun);
      const above = new Float32Array([1 / half, 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, -2 / TALL, 0, -x / half, -y / half, 1, 1]);
      this.into(this.tall); this.solid(above, 1);
      gl.bindTexture(gl.TEXTURE_2D, this.tall.tex); gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.into(this.cars); cast("cars", this.sun);
    // The river and the lake show the city upside down: the same city, drawn with height reversed.
    this.hasMirror = this.level === 2 && zoom > 13 && this.waters.some((s) => s.pieces.length > 0);
    if (this.hasMirror) {
      const cv = this.map.getCanvas(), w = Math.max(1, cv.width >> 1), h = Math.max(1, cv.height >> 1);
      if (!this.mirror || this.mirror.w !== w || this.mirror.h !== h) { this.mirror?.free(); this.mirror = target(gl, w, h, "picture"); }
      const flip = mf.slice(); for (let i = 8; i < 12; i++) flip[i] = -flip[i];
      this.into(this.mirror); this.solid(flip, 2); cast("mirror", flip);
    }
    const cv = this.map.getCanvas(); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cv.width, cv.height); gl.bindVertexArray(null); gl.enable(gl.BLEND);
    if (!this.ready && this.buildings.length + this.waters.length) { this.ready = true; this.onReady(); }
  }
  private into(t: Target) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); }
  private solid(matrix: Float32Array, part: number) {
    const gl = this.gl, p = this.building; gl.useProgram(p.p); this.bind(p, part === 0);
    gl.uniformMatrix4fv(p.u.u_m, false, matrix); gl.uniform1i(p.u.u_part, part); gl.uniform1f(p.u.u_grow, this.grow); gl.uniform1f(p.u.u_cap, this.cap); gl.uniform1f(p.u.u_mpp, this.mpp);
    this.draw(this.buildings, p);
  }

  /** Gives any of our programs the light. `live` false: while the shadow pictures themselves are being drawn. */
  bind(p: Program, live = true) {
    const gl = this.gl, fx = this.on && live ? this.level : 0;
    const put = (unit: number, kind: number, tex: WebGLTexture | null, name: string) => { if (!(name in p.u)) return; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, tex); gl.uniform1i(p.u[name], unit); };
    put(4, gl.TEXTURE_2D, fx ? this.shade.tex : null, "u_shade"); put(5, gl.TEXTURE_2D, fx ? this.cars.tex : null, "u_shade_cars");
    put(6, gl.TEXTURE_2D, fx ? this.tall.tex : null, "u_tall"); put(7, gl.TEXTURE_2D_ARRAY, this.tex ?? null, "u_tex");
    gl.uniformMatrix4fv(p.u.u_sun, false, this.sun); gl.uniform4fv(p.u.u_area, this.area); gl.uniform3fv(p.u.u_eye, this.eye); gl.uniform1f(p.u.u_far, this.far);
    gl.uniform1f(p.u.u_time, this.calm ? 0 : (performance.now() / 1000) % 3600); gl.uniform1f(p.u.u_fx, fx);
    gl.activeTexture(gl.TEXTURE0);
  }

  // ---------- the two layers, slotted between MapLibre's own ----------
  private layer(id: string, mode: "2d" | "3d", draw: () => void): CustomLayerInterface {
    return { id, type: "custom", renderingMode: mode, render: () => { if (this.on && this.ready) draw(); } };
  }
  layers() {
    const flatState = () => { const gl = this.gl; gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); };
    return {
      water: this.layer("water-light", "2d", () => {
        const gl = this.gl, p = this.water, cv = this.map.getCanvas(); flatState(); gl.useProgram(p.p); this.bind(p);
        gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, this.hasMirror ? this.mirror!.tex : null); gl.uniform1i(p.u.u_mirror, 8); gl.activeTexture(gl.TEXTURE0);
        gl.uniform1f(p.u.u_has, this.hasMirror ? 1 : 0); gl.uniform2f(p.u.u_view, cv.width, cv.height); gl.uniform1f(p.u.u_mpp, this.mpp); gl.uniformMatrix4fv(p.u.u_m, false, this.m);
        this.draw(this.waters, p); gl.bindVertexArray(null);
      }),
      buildings: this.layer("building-light", "3d", () => {
        const gl = this.gl; gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
        // Shapes first, light second: nothing hidden behind something else is ever lit, which saves most of the work downtown.
        gl.colorMask(false, false, false, false); this.solid(this.m, 3); gl.colorMask(true, true, true, true);
        gl.depthMask(false); this.solid(this.m, 0);
        const p = this.ground; gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(p.p); this.bind(p);
        gl.uniformMatrix4fv(p.u.u_m, false, this.m); gl.uniform1f(p.u.u_reach, Math.max(6000, this.far * 14)); gl.bindVertexArray(this.quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null); gl.depthMask(true);
      }),
    };
  }
}

type Target = { fbo: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number; free(): void };
function target(gl: WebGL2RenderingContext, w: number, h: number, kind: "shadow" | "heights" | "picture"): Target {
  const fbo = gl.createFramebuffer()!, tex = gl.createTexture()!, set = (k: number, v: number) => gl.texParameteri(gl.TEXTURE_2D, k, v);
  let depth: WebGLRenderbuffer | null = null;
  gl.bindTexture(gl.TEXTURE_2D, tex); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  set(gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); set(gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); set(gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (kind === "shadow") {
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
    if (comparesDepth(gl)) { set(gl.TEXTURE_MIN_FILTER, gl.LINEAR); set(gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); set(gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); }
    else { set(gl.TEXTURE_MIN_FILTER, gl.NEAREST); set(gl.TEXTURE_MAG_FILTER, gl.NEAREST); }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  } else {
    gl.texStorage2D(gl.TEXTURE_2D, kind === "heights" ? 8 : 1, gl.RGBA8, w, h); set(gl.TEXTURE_MIN_FILTER, kind === "heights" ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  }
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error(`cannot draw ${kind}`);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, w, h, free: () => { gl.deleteFramebuffer(fbo); gl.deleteTexture(tex); gl.deleteRenderbuffer(depth); } };
}
/** Looking at a square of the city from the sun. */
function sunView(x: number, y: number, half: number) {
  const [a, b, c] = SUN, l = Math.hypot(a, b), r = [-b / l, a / l, 0], u = [-c * (a / l), -c * (b / l), l], deep = half * 1.5 + TALL;
  const m = new Float32Array(16);
  for (let i = 0; i < 3; i++) { m[i * 4] = r[i] / half; m[i * 4 + 1] = u[i] / half; m[i * 4 + 2] = -SUN[i] / deep; }
  m[12] = -(r[0] * x + r[1] * y) / half; m[13] = -(u[0] * x + u[1] * y) / half; m[14] = (a * x + b * y) / deep; m[15] = 1;
  return m;
}
/** Where the camera is: the one point that lands on no pixel, x, y and w all zero. */
function eyeOf(m: Float64Array) {
  const row = (r: number) => [m[r], m[4 + r], m[8 + r], -m[12 + r]], [a, b, c] = [row(0), row(1), row(3)];
  const det = (i: number, j: number, k: number) => a[i] * (b[j] * c[k] - b[k] * c[j]) - a[j] * (b[i] * c[k] - b[k] * c[i]) + a[k] * (b[i] * c[j] - b[j] * c[i]);
  const d = det(0, 1, 2) || 1;
  return [det(3, 1, 2) / d, det(0, 3, 2) / d, det(0, 1, 3) / d];
}
