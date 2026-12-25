// Opens the app in a separate, temporary Chrome window and measures it. No extra packages needed.
// Usage: node scripts/measure.mjs [desktop|phone|phone-slow] [--only=speed|motion|look|tap] [--url=...] [--shots=folder]
// Run speed checks one at a time: two at once would slow each other down.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const profile = process.argv[2]?.startsWith("--") ? "desktop" : process.argv[2] ?? "desktop";
const base = arg("url", "http://localhost:3210"), shots = arg("shots", ""), only = arg("only", "");
const doing = (k) => !only || only === k;
const P = {
  desktop: { w: 1440, h: 900, dpr: 2, mobile: false, cpu: 1 },
  phone: { w: 390, h: 844, dpr: 3, mobile: true, cpu: 4 },
  // Chrome's "slow phone" recipe: processor slowed six times, ordinary 4G.
  "phone-slow": { w: 390, h: 844, dpr: 3, mobile: true, cpu: 6, net: { latency: 60, down: 9e6 / 8, up: 3e6 / 8 } },
}[profile];

if (!(await fetch(base).then((r) => r.ok, () => false))) { console.error(`Nothing is running at ${base}. Start the app first with: npm start`); process.exit(1); }

const dir = mkdtempSync(join(tmpdir(), "leaveby-measure-")), port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(arg("chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"), [
  `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, "--headless=new", "--no-first-run", "--no-default-browser-check",
  "--use-angle=metal", "--enable-gpu", "--hide-scrollbars", `--window-size=${P.w},${P.h}`, "about:blank",
], { stdio: "ignore" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let tab;
for (let i = 0; i < 50 && !tab; i++) { await wait(200); tab = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === "page"), () => null); }
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let n = 0; const waiting = new Map(), problems = [], bytes = { total: 0, own: 0 }, urls = new Map();
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
  if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) problems.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Log.entryAdded" && ["error", "warning"].includes(m.params.entry.level)) problems.push(m.params.entry.text);
  if (m.method === "Network.responseReceived") urls.set(m.params.requestId, m.params.response.url);
  if (m.method === "Network.loadingFinished") { bytes.total += m.params.encodedDataLength; if (urls.get(m.params.requestId)?.startsWith(base)) bytes.own += m.params.encodedDataLength; }
};
const send = (method, params = {}) => new Promise((r) => { waiting.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (expression) => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.error) throw new Error(`${r.error.message} in ${expression.slice(0, 90)}`); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const shot = async (name) => { if (!shots) return; mkdirSync(shots, { recursive: true }); const r = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(shots, `${profile}-${name}.png`), Buffer.from(r.result.data, "base64")); };

/** Real time between drawn frames while `during` runs. */
const FPS = `async (ms, during) => { const t=[]; let on=true, last=performance.now(); const f=(n)=>{t.push(n-last); last=n; if(on) requestAnimationFrame(f);}; requestAnimationFrame(f); during?.(); await new Promise(r=>setTimeout(r,ms)); on=false; t.shift(); t.shift(); const s=[...t].sort((a,b)=>a-b), sum=t.reduce((a,b)=>a+b,0);
  return { fps:+(1000*t.length/sum).toFixed(1), median:+s[s.length>>1].toFixed(1), p95:+s[Math.floor(s.length*.95)].toFixed(1), worst:+s.at(-1).toFixed(0), over33:t.filter(x=>x>33.4).length, frames:t.length }; }`;

try {
  for (const d of ["Page", "Runtime", "Log", "Network"]) await send(`${d}.enable`);
  await send("Emulation.setDeviceMetricsOverride", { width: P.w, height: P.h, deviceScaleFactor: P.dpr, mobile: P.mobile });
  if (P.mobile) await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  if (P.cpu > 1) await send("Emulation.setCPUThrottlingRate", { rate: P.cpu });
  if (P.net) await send("Network.emulateNetworkConditions", { offline: false, latency: P.net.latency, downloadThroughput: P.net.down, uploadThroughput: P.net.up });
  if (arg("trip")) { const [home, work] = arg("trip").split(","); await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("leaveby.trip.v1", ${JSON.stringify(JSON.stringify({ home, work, homeWalk: 6, workWalk: 4 }))})` }); }
  await send("Page.navigate", { url: `${base}/?perf${arg("query", "")}` });
  for (let i = 0; i < 80; i++) { await wait(250); if (await run('performance.getEntriesByName("map-complete").length > 0 && !!window.leaveby')) break; }
  const load = await run(`(()=>{const m=Object.fromEntries(performance.getEntriesByType("mark").filter(e=>e.name.startsWith("map")).map(e=>[e.name,Math.round(e.startTime)])); return {firstText:Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime), ...m};})()`);
  const loaded = { ...bytes }; await shot("1-start");
  // Numbers from a blank map would look wonderful and mean nothing, so prove something is on screen first.
  const drawn = await run(`new Promise(done => { const m=leaveby.map; m.once("render", () => { const c=m.getCanvas(), g=c.getContext("webgl2"), px=new Uint8Array(4), seen=new Set();
    for(let i=0;i<900;i++){ g.readPixels(Math.floor(c.width*((i%30)+.5)/30), Math.floor(c.height*(Math.floor(i/30)+.5)/30), 1,1,g.RGBA,g.UNSIGNED_BYTE,px); seen.add(px.join()); }
    done({ canvas: c.clientWidth+"x"+c.clientHeight, colours: seen.size }); }); m.triggerRepaint(); })`);
  if (drawn.canvas !== `${P.w}x${P.h}` || drawn.colours < 25) throw new Error(`The map is not being drawn: ${JSON.stringify(drawn)}`);
  const gl = await run(`(()=>{const c=document.createElement("canvas").getContext("webgl2"),e=c.getExtension("WEBGL_debug_renderer_info");return c.getParameter(e.UNMASKED_RENDERER_WEBGL)})()`);
  const report = { profile, gpu: gl, drawn, load, kilobytesWithoutMapTiles: Math.round(loaded.own / 1024), trains: await run("leaveby.trainCount") };
  if (doing("speed")) {
  report.pan = await run(`(${FPS})(4000, () => { const m=leaveby.map, c=m.getCenter(); m.easeTo({center:[c.lng-.012,c.lat+.02], bearing:m.getBearing()+70, duration:3900, easing:t=>t}); })`);
  await shot("2-after-pan");
  report.zoom = await run(`(${FPS})(4000, () => { const m=leaveby.map; m.easeTo({zoom:11, duration:1900}); setTimeout(()=>m.easeTo({zoom:15.5,duration:1900}),2000); })`);
  }
  if (doing("speed")) {
  await run("void leaveby.map.jumpTo({zoom:11.3, center:[-87.68,41.89], pitch:30, bearing:0})"); await wait(1500); await shot("3-city");
  await run(`(()=>{const t=leaveby.audit().filter(t=>t.v>6 && (t.id.startsWith("Brn")||t.id.startsWith("Org"))).sort((a,b)=>a.id<b.id?-1:1)[0]; leaveby.ev.onTrain(t.id); })()`);
  await wait(3500);
  report.ride = await run(`(${FPS})(5000)`); await shot("4-ride");
  }

  // Do trains stay on the tracks, and do they ever jump? Sampled every frame across at least one data refresh.
  if (doing("motion")) report.motion = await run(`(async()=>{ leaveby.ev.onEmpty(); const prev=new Map(), t0=performance.now(); let overlaps=new Set(), jump=0, back=0, off=0, n=0, fastest=0, last=t0;
    while(performance.now()-t0<23000){ await new Promise(requestAnimationFrame); const now=performance.now(), dt=(now-last)/1000; last=now; for(const o of leaveby.overlaps()) overlaps.add(o.replace(/ by.*/,""));
      for(const t of leaveby.audit()){ const p=prev.get(t.id); off=Math.max(off,t.off); fastest=Math.max(fastest,t.v); if(p!==undefined){ const d=t.s-p; if(Math.abs(d)<1500){ jump=Math.max(jump,d-t.v*dt); back=Math.min(back,d);} } prev.set(t.id,t.s); n++; } }
    return { samples:n, trainsInsideEachOther:[...overlaps], metresOffTrack:+off.toFixed(2), largestJumpMetres:+jump.toFixed(1), movedBackwardsMetres:+back.toFixed(2), fastestKmh:Math.round(fastest*3.6) }; })()`);
  if (only === "tap") { // genuine clicks (or finger taps) on a train and a station
    const press = async (x, y) => {
      if (P.mobile) { await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
      else for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    };
    const drag = async (x, y, dx, dy) => {
      const at = (type, i) => P.mobile ? send("Input.dispatchTouchEvent", { type: ["touchStart", "touchMove", "touchEnd"][type], touchPoints: type === 2 ? [] : [{ x: x + dx * i / 8, y: y + dy * i / 8 }] })
        : send("Input.dispatchMouseEvent", { type: ["mousePressed", "mouseMoved", "mouseReleased"][type], x: x + dx * i / 8, y: y + dy * i / 8, button: "left", buttons: type === 2 ? 0 : 1, clickCount: 1 });
      await at(0, 0); for (let i = 1; i <= 8; i++) { await at(1, i); await wait(16); } await at(2, 8);
    };
    const panel = () => run(`document.querySelector(".dock .panel")?.innerText.replaceAll("\\n", " | ").slice(0, 110) ?? null`);
    const spot = await run(`(()=>{ const e=leaveby, k=e.rails.scales().track; for (const t of e.trains.values()) { const a=e.rails.trainPoint(t,t.s,k,{}), p=e.rails.project(a.x,a.y,a.z+3);
      if (p && p[0]>${P.mobile ? 30 : 420} && p[0]<innerWidth-90 && p[1]>90 && p[1]<innerHeight*${P.mobile ? 0.6 : 0.9}) return [t.id, ...p]; } return null; })()`);
    await press(spot[1], spot[2]); await wait(2600);
    const following = () => run(`(()=>{ const id=leaveby.followId, t=leaveby.trains.get(id); if(!t) return id; const a=leaveby.rails.trainPoint(t,t.s,leaveby.rails.scales().track,{}), p=leaveby.rails.project(a.x,a.y,a.z); return id+" at "+p.map(Math.round); })()`);
    report.tap = { aimedAt: spot[0], panel: await panel(), following: await following() }; await shot("tap-train");
    await drag(P.mobile ? 200 : 900, 300, 60, 60); await wait(400);
    report.tap.afterDrag = { following: await following(), panel: await panel() };
    await run(`document.querySelector(".ride .round").click()`); await run(`void leaveby.map.jumpTo({ center: [-87.6339, 41.8827], zoom: 15.4 })`); await wait(700);
    const st = await run(`(()=>{ const e=leaveby, s=e.net.stations.find(s=>s.name==="Washington/Wells"); return e.rails.project(s.x,s.y,s.z); })()`);
    await press(st[0], st[1]); await wait(1900);
    report.tap.station = await panel();
  }
  report.effects = await run("leaveby.effects");
  report.pixelRatio = await run("leaveby.map.getPixelRatio()");
  if (only === "look") { // every panel, one picture each
    const press = (label) => `[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent).includes("${label}")).click()`;
    const steps = { station: 'leaveby.ev.onStation("41220")', find: press("Find a station"), about: `document.querySelector(".source").click()`, howard: 'leaveby.ev.onStation("40900")', alerts: `document.querySelector(".source.warn, .about .link, .alert-row")?.click()`, edit: `${press("Close")}; setTimeout(() => ${press(arg("trip") ? "Edit trip" : "Set up my trip")}, 100)`, flat: `${press("Close")}; ${press("2D map")}` };
    for (const [name, js] of Object.entries(steps)) { await run(`void (() => { ${js} })()`); await wait(1900); await shot(`look-${name}`);
      if (name === "station") report.metresFromTappedStation = await run(`(()=>{const c=leaveby.map.getCenter(); return Math.round(Math.hypot((c.lng+87.652866)*82900,(c.lat-41.925051)*111200))})()`); }
  }
  report.consoleProblems = [...new Set(problems)];
  console.log(JSON.stringify(report, null, 1));
} finally { ws.close(); chrome.kill(); await wait(600); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
