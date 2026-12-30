import test, { mock } from "node:test";
import assert from "node:assert/strict";
import "./hooks.mjs";
const { network } = await import("../lib/server/network.ts");
const { sampleSource } = await import("../lib/server/sample.ts");
const { ctaSource } = await import("../lib/server/cta.ts");
const { placeReport, courseAt, queues, trainLength } = await import("../lib/motion.ts");
const { projectOnTrack } = await import("../lib/network.ts");
const { findRoutes, answer, changes } = await import("../lib/plan.ts");
const { fromChicago, parseCta, chicago } = await import("../lib/chicago.ts");
const { toModel, toLngLat } = await import("../lib/geo.ts");

const { shared } = await import("../lib/server/shared.ts");
const { usuallyBusy } = await import("../lib/busy.ts");

const net = network();
const id = (name, line) => net.stations.find((s) => s.name === name && s.lines.includes(line)).id;
const idx = (name, line) => net.byId.get(id(name, line));
const at = (ms) => mock.timers.enable({ apis: ["Date"], now: ms });
const RUSH = fromChicago(2027, 1, 13, 8, 0), NIGHT = fromChicago(2027, 1, 13, 3, 0);

test("Chicago clock, including daylight saving", () => {
  assert.equal(new Date(fromChicago(2027, 1, 13, 8)).toISOString(), "2027-01-13T14:00:00.000Z");
  assert.equal(new Date(fromChicago(2027, 7, 1, 8)).toISOString(), "2027-07-01T13:00:00.000Z");
  assert.equal(parseCta("2027-01-13T08:00:00"), RUSH);
  assert.equal(parseCta("20270113 08:00:00"), RUSH);
  assert.equal(chicago(RUSH).hour, 8);
});

test("coordinates survive a round trip", () => {
  const [x, y] = toModel(-87.9, 41.98), [lng, lat] = toLngLat(x, y);
  assert.ok(Math.abs(lng + 87.9) < 1e-9 && Math.abs(lat - 41.98) < 1e-9);
});

test("tracks have no jumps or sharp kinks", () => {
  for (const p of net.patterns) {
    let worst = 0, bend = 0;
    for (let i = 2; i < p.n; i++) {
      worst = Math.max(worst, Math.hypot(p.x[i] - p.x[i - 1], p.y[i] - p.y[i - 1]));
      const a = Math.atan2(p.y[i] - p.y[i - 1], p.x[i] - p.x[i - 1]) - Math.atan2(p.y[i - 1] - p.y[i - 2], p.x[i - 1] - p.x[i - 2]);
      bend = Math.max(bend, Math.abs(Math.atan2(Math.sin(a), Math.cos(a))));
    }
    assert.ok(worst < 14, `${p.line} ${p.dest}: step ${worst}`);
    assert.ok(bend < 0.75, `${p.line} ${p.dest}: bend ${bend}`);
    for (let k = 1; k < p.stops.length; k++) assert.ok(p.stops[k].s > p.stops[k - 1].s);
  }
});

test("every reported train is placed on its own line, going the right way", async (t) => {
  for (const when of [RUSH, NIGHT, fromChicago(2027, 1, 16, 14), fromChicago(2026, 12, 25, 10)]) {
    at(when);
    const { trains } = await sampleSource.trains();
    t.diagnostic(`${new Date(when).toISOString()}: ${trains.length} trains`);
    assert.ok(trains.length >= 8);
    for (const r of trains) {
      const c = placeReport(net, r);
      assert.ok(c, `${r.line} ${r.run} not placed`);
      assert.equal(c.pattern.line, r.line);
      const [x, y] = toModel(r.lng, r.lat);
      assert.ok(projectOnTrack(c.pattern, x, y, 0, c.pattern.len).off < 5);
      assert.equal(net.stations[c.pattern.stops[c.next].station].id, r.nextStation);
      let last = -1; // moves forwards only
      for (let s = 0; s < 400; s += 5) { const d = courseAt(c, when + s * 1000); assert.ok(d >= last - 1e-6); last = d; }
    }
    mock.timers.reset();
  }
});

test("run numbers are unique enough to follow a train", async (t) => {
  at(RUSH);
  const { trains } = await sampleSource.trains(), ids = trains.map((r) => `${r.line}-${r.run}`);
  t.diagnostic(`${ids.length - new Set(ids).size} clashes in ${ids.length}`);
  assert.equal(new Set(ids).size, ids.length);
  mock.timers.reset();
});

test("routes make sense", (t) => {
  const show = (r) => `${r.legs.map((l) => `${l.pattern.line}→${net.stations[l.pattern.stops[l.to].station].name}`).join(" ")} ${Math.round(r.total / 60)} min`;
  const best = (a, b, when = RUSH) => { const r = findRoutes(net, a, b, when); t.diagnostic(`${net.stations[a].name} to ${net.stations[b].name}: ${r.map(show).join(" | ")}`); return r[0]; };
  assert.equal(best(idx("Kimball", "Brn"), idx("Merchandise Mart", "Brn")).legs.length, 1);
  assert.equal(best(idx("Fullerton", "Red"), idx("Belmont", "Red")).legs[0].ride < 400, true);
  assert.equal(best(idx("O'Hare", "Blue"), idx("Midway", "Org")).legs.length, 2);
  assert.ok(best(idx("Davis", "P"), idx("Roosevelt", "Red"), fromChicago(2027, 1, 13, 13)).legs.length >= 2); // no express at midday
  assert.ok(best(idx("Cottage Grove", "G"), idx("Ashland/63rd", "G")));
  assert.ok(best(idx("Dempster-Skokie", "Y"), idx("54th/Cermak", "Pink")));
});

test("every pair of stations gets an answer at rush hour", () => {
  for (let a = 0; a < net.stations.length; a += 7) for (let b = 0; b < net.stations.length; b += 5) if (a !== b) assert.ok(findRoutes(net, a, b, RUSH).length, `${net.stations[a].name}-${net.stations[b].name}`);
});

test("the commute answer picks a train you can reach and warns about gaps", async (t) => {
  at(RUSH);
  const home = id("Western", "Brn"), routes = findRoutes(net, net.byId.get(home), idx("Merchandise Mart", "Brn"), RUSH);
  const { arrivals } = await sampleSource.arrivals(home);
  const a = answer(net, routes, arrivals, 6, RUSH);
  t.diagnostic(JSON.stringify({ leaveIn: a.leaveIn, line: a.option.arrival.line, dest: a.option.arrival.dest, status: a.status, every: a.every, later: a.later.length }));
  assert.equal(a.kind, "go");
  assert.ok(a.option.arrival.at - RUSH >= 6 * 60e3 - 20e3);
  assert.equal(a.option.arrival.dest, "Loop");
  const base = { ...a.option.arrival, delayed: false }, mk = (...mins) => mins.map((m) => ({ ...base, at: RUSH + m * 60e3 }));
  assert.equal(answer(net, routes, mk(3, 9, 15), 6, RUSH).status, "Running normally");
  assert.match(answer(net, routes, mk(9, 40), 6, RUSH).status, /next is 31 min later/);
  assert.match(answer(net, routes, mk(25, 30), 6, RUSH).status, /no train for the next 25 min/);
  assert.equal(answer(net, routes, mk(3), 6, RUSH).kind, "none");
  mock.timers.reset();
});

test("live answers are read the way the documentation describes them", async () => {
  process.env.CTA_TRAIN_API_KEY = "test-key";
  let asked = "";
  mock.method(globalThis, "fetch", async (u) => {
    asked = String(u);
    return Response.json({ ctatt: { tmst: "2027-01-13T08:00:10", errCd: "0", errNm: null, route: [
      { "@name": "red", train: [
        { rn: "801", destSt: "30173", destNm: "Howard", trDr: "1", nextStaId: "41220", nextStpId: "30234", nextStaNm: "Fullerton", prdt: "2027-01-13T08:00:00", arrT: "2027-01-13T08:01:30", isApp: "0", isDly: "0", flags: null, lat: "41.91", lon: "-87.65", heading: "350" },
        { rn: "802", destNm: "Howard", nextStaId: "41220", nextStpId: "30234", prdt: "2027-01-13T08:00:00", arrT: "2027-01-13T08:01:30", lat: "", lon: "" }] },
      { "@name": "y", train: { rn: "590", destNm: "Skokie", nextStaId: "40140", nextStpId: "30026", prdt: "2027-01-13T08:00:00", arrT: "2027-01-13T08:02:00", isDly: "1", lat: "42.02", lon: "-87.70" } },
      { "@name": "pink" }] } });
  });
  const { trains } = await ctaSource.trains();
  assert.match(asked, /ttpositions\.aspx\?rt=red,blue,brn,g,org,p,pink,y&outputType=JSON&key=test-key/);
  assert.deepEqual(trains.map((x) => [x.line, x.run, x.delayed]), [["Red", "801", false], ["Y", "590", true]]);
  assert.equal(trains[0].at, RUSH);
  assert.equal(trains[0].destStation, id("Howard", "Red")); // CTA sends a platform number, not a station
  const c = placeReport(net, trains[0]);
  assert.equal(c.pattern.dest, "Howard");
  mock.restoreAll(); delete process.env.CTA_TRAIN_API_KEY;
});

test("a direct train beats an earlier one with a pointless change", () => {
  const a = idx("Merchandise Mart", "Brn"), b = idx("Western", "Brn"), routes = findRoutes(net, a, b, RUSH);
  const at = (line, dest, stop, min) => ({ run: line + min, line, dest, destStation: null, stop, at: RUSH + min * 60e3, scheduled: false, delayed: false });
  const r = answer(net, routes, [at("P", "Linden", 30090, 5), at("Brn", "Kimball", 30090, 9), at("Brn", "Kimball", 30090, 16)], 4, RUSH);
  assert.equal(r.option.arrival.line, "Brn");
  assert.equal(r.option.route.legs.length, 1);
  assert.equal(r.leaveIn, 3); // 9 minutes, less a 4 minute walk and 2 to spare
  const tight = answer(net, routes, [at("Brn", "Kimball", 30090, 5)], 4, RUSH);
  assert.equal(tight.leaveIn, 0); // no time to spare, but still catchable: "Leave now"
});

test("CTA alerts are sorted by what they mean for a trip", async () => {
  const { loadAlerts } = await import("../lib/server/alerts.ts");
  const { tripAlerts, stationAlerts } = await import("../lib/alerts.ts");
  at(RUSH);
  const R = (...l) => l.map((ServiceId) => ({ ServiceType: "R", ServiceId })), T = (...s) => s.map((ServiceId) => ({ ServiceType: "T", ServiceId }));
  const raw = (AlertId, Headline, EventStart, Service, more = {}) => ({ AlertId, Headline, ShortDescription: "Text &amp; more", Impact: "Special Note", MajorAlert: "0", EventStart, EventEnd: null, ImpactedService: { Service }, ...more });
  const howard = id("Howard", "Red"), kimball = id("Kimball", "Brn"), mart = id("Merchandise Mart", "Brn");
  const reply = (body) => mock.method(globalThis, "fetch", async () => Response.json({ CTAAlerts: { ErrorCode: "0", ErrorMessage: null, ...body } }));
  reply({ Alert: [
    raw("1", "State/Lake Elevated Station Temporary Closure", "2026-01-05", R("Brn", "G")),
    raw("2", "Yellow Line Experiencing Delays", "2027-01-13T07:43:00", [...T(howard), ...R("Y")]),
    raw("3", "Elevator at Kimball Temporarily Out-of-Service", "2027-01-12T06:55:00", [...T(kimball), ...R("Brn")], { Impact: "Elevator Status" }),
    raw("4", "Something nobody has seen before", "2027-01-13T07:00:00", R("Brn")[0]),
    raw("5", "Brown Line Delays", "2027-01-14T04:00:00", R("Brn")),
    raw("6", "Brown Line Delays", "2027-01-10", R("Brn"), { EventEnd: "2027-01-11" }),
    raw("8", "Trains Suspended Systemwide", "2027-01-13T07:50:00", { ServiceType: "X", ServiceId: "Rail", ServiceName: "All Train Routes" }),
    raw("7", "Merchandise Mart Station Closed", "2026-12-01", [...T(mart), ...R("Brn")]),
  ] });
  const { alerts } = await loadAlerts();
  assert.deepEqual(Object.fromEntries(alerts.map((a) => [a.id, a.kind])), { 1: "notice", 2: "trouble", 3: "elevator", 4: "trouble", 7: "notice", 8: "trouble" }); // 5 has not begun, 6 is over
  assert.ok(alerts.every((a) => a.text === "Text & more"));
  const ids = (x) => x.map((a) => a.id).sort();
  const brown = tripAlerts(net, findRoutes(net, net.byId.get(kimball), net.byId.get(mart), RUSH)[0], alerts);
  assert.deepEqual([ids(brown.trouble), ids(brown.elevators)], [["4", "7", "8"], ["3"]]);
  const red = tripAlerts(net, findRoutes(net, net.byId.get(howard), idx("Belmont", "Red"), RUSH)[0], alerts);
  assert.deepEqual([ids(red.trouble), ids(red.elevators)], [["8"], []]); // a Yellow Line delay is not a Red Line rider's problem
  assert.deepEqual(ids(stationAlerts(net.stations[net.byId.get(howard)], alerts)), ["2", "8"]);
  for (const ErrorCode of ["25", "50"]) {
    mock.restoreAll(); reply({ ErrorCode, Alert: undefined });
    assert.deepEqual((await loadAlerts()).alerts, []);
  }
  mock.restoreAll(); reply({ ErrorCode: "106" });
  await assert.rejects(loadAlerts());
  mock.restoreAll(); mock.timers.reset();
});

test("the planner steers around trouble, but never into silence", async (t) => {
  const { toAvoid, dodged, tripAlerts } = await import("../lib/alerts.ts");
  const mk = (title, lines, stations = [], text = "", kind = "trouble") => ({ id: title, title, text, kind, since: null, lines, stations });
  const plan = (a, b, alerts) => { const avoid = toAvoid(net, alerts); return { avoid, r: findRoutes(net, a, b, RUSH, avoid) }; };
  const uses = (r) => r.legs.map((l) => l.pattern.line);
  const at = (r) => r.legs.slice(1).map((l) => net.stations[l.pattern.stops[l.from].station].name);

  // Fullerton to Roosevelt: Red is direct; without it, Brown or Purple and a change.
  const a = idx("Fullerton", "Red"), b = idx("Roosevelt", "Red"), usual = findRoutes(net, a, b, RUSH)[0];
  assert.deepEqual(uses(usual), ["Red"]);
  const stop = [mk("Red Line Service Suspended", ["Red"])], out = plan(a, b, stop);
  t.diagnostic(`Red suspended: ${uses(out.r[0])} via ${at(out.r[0])}`);
  assert.ok(!uses(out.r[0]).includes("Red"));
  assert.deepEqual(dodged(net, usual, out.r[0], stop, out.avoid), stop);
  assert.ok(out.r.some((r) => uses(r)[0] === "Red"), "the troubled train stays as a last resort");
  assert.ok(out.r[0].total < 3600, "marking down never leaks into the times we show");

  // The trains listed after it mustn't be on the line we just avoided.
  const train = (r, min) => { const p = r.legs[0].pattern; return { run: p.line + min, line: p.line, dest: p.dest, destStation: null, stop: p.stops[r.legs[0].from].stop, at: RUSH + min * 60e3, scheduled: false, delayed: false }; };
  const go = answer(net, out.r, [train(usual, 4), train(out.r[0], 6), train(usual, 8), train(out.r[0], 14)], 2, RUSH);
  assert.notEqual(go.option.arrival.line, "Red");
  assert.ok(go.later.length && go.later.every((o) => o.arrival.line !== "Red"));

  // Only one line serves the trip: same answer, warned about, nothing claimed to be avoided.
  const only = plan(idx("Kimball", "Brn"), idx("Western", "Brn"), [mk("Brown Line Service Suspended", ["Brn"])]);
  assert.deepEqual(uses(only.r[0]), ["Brn"]);
  assert.equal(tripAlerts(net, only.r[0], [mk("Brown Line Service Suspended", ["Brn"])]).trouble.length, 1);

  // A closed station is no place to change, but closing one entrance is not closing the station.
  const c = idx("Western", "Org"), d = idx("Logan Square", "Blue"), via = at(findRoutes(net, c, d, RUSH)[0])[0];
  const st = net.stations.find((s) => s.name === via), shut = [mk(`${via} Station Closed`, st.lines, [st.id], "", "notice")];
  const alt = at(plan(c, d, shut).r[0]); t.diagnostic(`${via} closed: change at ${alt}`);
  assert.ok(!alt.includes(via));
  assert.equal(toAvoid(net, [mk(`${via} Entrance Closed`, st.lines, [st.id], "", "notice")]).closed.size, 0);

  // Suspended earlier, now recovering, counts as a delay; unknown news and elevators change nothing.
  assert.equal(toAvoid(net, [mk("Red Line Residual Delays", ["Red"], [], "Trains were suspended earlier; service has resumed.")]).lines.get("Red"), 300);
  assert.equal(toAvoid(net, [mk("Something new", ["Red"]), mk("Elevator closed", ["Red"], [st.id], "", "elevator")]).lines.size, 0);
  const began = performance.now(); for (let i = 0; i < 20; i++) plan(c, d, stop); t.diagnostic(`planning takes ${((performance.now() - began) / 20).toFixed(1)} ms`);
});

test("trains sharing a track are told apart from trains passing each other", () => {
  const g = net.patterns.find((p) => p.line === "G" && p.stops.some((q) => q.station === idx("Clark/Lake", "G")));
  const s = g.stops.find((q) => q.station === idx("Clark/Lake", "G")).s, i = Math.round(s / g.step);
  const near = net.patterns.filter((p) => p.line !== "G").map((p) => ({ pattern: p, ...projectOnTrack(p, g.x[i], g.y[i], 0, p.len) })).filter((q) => q.off < 6 && !q.pattern.under[Math.round(q.s / q.pattern.step)]);
  const heading = (p, d) => { const k = Math.min(p.n - 2, Math.round(d / p.step)); return Math.atan2(p.y[k + 1] - p.y[k], p.x[k + 1] - p.x[k]); };
  const same = near.filter((q) => Math.cos(heading(q.pattern, q.s) - heading(g, s)) > 0), other = near.filter((q) => Math.cos(heading(q.pattern, q.s) - heading(g, s)) < 0);
  assert.ok(same.length && other.length);
  const me = { pattern: g, s: s - 40 };
  for (const q of same) { const [r] = queues([me, q]); assert.equal(r?.ahead, q); assert.ok(r.room < 0); assert.equal(queues([q, me])[0].ahead, q); }
  for (const q of other) assert.equal(queues([me, q]).length, 0);
});

test("usual busyness follows the kind of day and never invents a number", () => {
  const s = id("Clark/Lake", "Blue"), sunday = fromChicago(2027, 1, 17, 12), holiday = Object.keys(net.holidays).find((d) => net.holidays[d] === 0);
  assert.equal(usuallyBusy(s, RUSH, net.holidays).label, "Usually very busy on weekdays");
  assert.match(usuallyBusy(s, sunday, net.holidays).label, /Sundays and holidays$/);
  assert.match(usuallyBusy(s, fromChicago(+holiday.slice(0, 4), +holiday.slice(4, 6), +holiday.slice(6), 12), net.holidays).label, /Sundays and holidays$/);
  assert.equal(usuallyBusy("nowhere", RUSH, net.holidays), null);
  const some = net.stations.map((q) => usuallyBusy(q.id, RUSH, net.holidays)).filter(Boolean);
  assert.ok(some.length > 135);
  assert.equal(new Set(some.map((b) => b.level)).size, 4);
});

test("a slow or broken feed neither keeps people waiting nor gets hammered", async () => {
  let calls = 0, mode = "ok", now = 1e12; const clock = mock.method(Date, "now", () => now), quiet = mock.method(console, "error", () => {});
  const get = shared(20e3, 180e3, async () => { calls++; if (mode === "bad") throw new Error("down"); if (mode === "hang") await new Promise((r) => setTimeout(r, 2500)); return { at: Date.now(), n: calls }; });
  try {
    mode = "bad";
    for (let i = 0; i < 50; i++) await assert.rejects(get("x"));
    assert.equal(calls, 1); // fifty visitors, one call
    now += 6e3; mode = "ok";
    assert.equal((await Promise.all(Array.from({ length: 50 }, () => get("x"))))[49].n, 2);
    now += 25e3; mode = "bad";
    assert.deepEqual([(await get("x")).n, (await get("x")).n, calls], [2, 2, 3]);
    now += 25e3; mode = "hang";
    const t = performance.now(), old = await get("x");
    assert.ok(old.stale && old.n === 2 && performance.now() - t < 2000);
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal((await get("x")).n, 4); // the slow answer arrived meanwhile
    now += 400e3; mode = "bad";
    await assert.rejects(get("x")); // too old to show
  } finally { clock.mock.restore(); quiet.mock.restore(); }
});

const { starts, choose, walkTo, spotAt } = await import("../lib/start.ts");
const { likely } = await import("../lib/trip.ts");
test("your location becomes sensible start stations", () => {
  const wrigley = spotAt(-87.6553, 41.9484), addison = id("Addison", "Red"), lake = id("Clark/Lake", "Blue");
  const s = starts(net, wrigley, lake);
  assert.equal(s[0].station, addison);
  assert.ok(s[0].walk >= 2 && s[0].walk <= 6, `${s[0].walk} min`);
  assert.ok(s.length <= 3 && !s.some((x) => x.station === lake));
  // Standing on every station in turn: it is offered first, a minute or two away, and another line is offered when one is near.
  for (const st of net.stations) { const [first] = starts(net, st, st.id === lake ? addison : lake); if (st.id !== lake) assert.ok(first.walk <= 3, st.name); }
  assert.deepEqual(starts(net, spotAt(-88.3, 41.9), lake), []); // far out in the suburbs
  assert.ok(starts(net, spotAt(-87.6309, 41.8857), addison).some((x) => net.stations[net.byId.get(x.station)].lines.includes("Red"))); // City Hall: the Red Line is round the corner
});

test("the best start wins, and doesn't flicker", () => {
  const plan = (station, walk, min) => ({ start: { station, walk }, result: min === null ? null : { kind: "go", option: { reach: RUSH + min * 60e3, route: { hassle: 0 } } } });
  assert.equal(choose([plan("a", 3, 30), plan("b", 9, 20)], null).start.station, "b"); // ten minutes sooner is worth six more on foot
  assert.equal(choose([plan("a", 3, 21), plan("b", 9, 20)], null).start.station, "a");
  assert.equal(choose([plan("a", 3, 24), plan("b", 3, 23)], "a").start.station, "a");
  assert.equal(choose([plan("a", 3, null), plan("b", 9, 20)], "a").start.station, "a"); // still loading
  assert.equal(choose([{ start: { station: "a", walk: 3 }, result: { kind: "none", reason: "" } }, plan("b", 9, 20)], "a").start.station, "b"); // nothing to catch
  assert.equal(choose([], null), undefined);
});

test("starting at a station counts minutes to the train, with no walk made up", () => {
  const a = idx("Merchandise Mart", "Brn"), b = idx("Western", "Brn"), routes = findRoutes(net, a, b, RUSH);
  const r = answer(net, routes, [{ run: "1", line: "Brn", dest: "Kimball", destStation: null, stop: 30090, at: RUSH + 4 * 60e3, scheduled: false, delayed: false }], null, RUSH);
  assert.equal(r.leaveIn, 4);
});

test("the likely trip: work in the morning, home later, never where you already are", () => {
  const p = { home: id("Southport", "Brn"), work: id("Clark/Lake", "Blue") }, stand = (x) => net.stations[net.byId.get(x)], EVE = fromChicago(2027, 1, 13, 18, 0);
  assert.equal(likely(net, p, stand(p.home), RUSH), p.work);
  assert.equal(likely(net, p, stand(p.work), EVE), p.home);
  assert.equal(likely(net, p, stand(p.home), EVE), p.work);
  assert.equal(likely(net, { home: p.home, work: null }, stand(p.work), EVE), null);
});

const { walks, Streets } = await import("../lib/walk.ts");
const { readFile } = await import("node:fs/promises");
const disk = async (f) => JSON.parse(await readFile(new URL(`../public/walk/${f}`, import.meta.url), "utf8"));
test("walks follow real streets", async () => {
  const go = async (lng, lat, st) => (await walks(spotAt(lng, lat), [net.stations[net.byId.get(st)]], disk))[st];
  const w = await go(-87.6553, 41.9484, id("Addison", "Red"));
  assert.ok(w.metres > 250 && w.metres < 500, `${w.metres} m`);
  assert.ok(w.steps.some((s) => /Addison/.test(s.text)));
  // Tracks and Lake Shore Drive are in the way, so Soldier Field is much further than it looks. 2,250 m by an independent router.
  const s = await go(-87.6167, 41.8623, id("Roosevelt", "Red"));
  assert.ok(s.metres > 2100 && s.metres < 2450, `${s.metres} m`);
  const line = s.line.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - s.line[i][0], p[1] - s.line[i][1]), 0);
  assert.ok(Math.abs(line - s.metres) < 5, "the line drawn is as long as the walk");
});

test("every station can be walked to", async () => {
  for (const s of net.stations) {
    const got = (await Promise.all([[250, 0], [-250, 0], [0, 250], [0, -250]].map(([x, y]) => walks({ x: s.x + x, y: s.y + y }, [s], disk)))).filter((w) => w[s.id]);
    assert.ok(got.length >= 2, s.name);
  }
});

test("turns are called the right way", () => {
  const map = new Streets(); // east along A St, then north up B St
  map.add({ n: ["", "A St", "B St"], e: [[1, 0, 0, 400, 0], [2, 400, 0, 0, 400]] });
  const w = map.ways({ x: 0, y: 0 }, { x: [[400, 400]] }).x;
  assert.deepEqual(w.steps.map((s) => s.text), ["Head east on A St toward B St", "Turn left onto B St"]); assert.deepEqual(w.steps.map((s) => s.turn), [null, 90]);
  assert.equal(w.metres, 400);
  // Hopping across C St and back onto A St is still one street.
  const hop = new Streets(); hop.add({ n: ["", "A St", "C St"], e: [[1, 0, 0, 200, 0], [2, 200, 0, 0, 20], [1, 200, 20, 200, 0]] });
  assert.deepEqual(hop.ways({ x: 0, y: 0 }, { x: [[400, 20]] }).x.steps, [{ text: "Head east on A St", metres: 210, turn: null }]);
});

test("never sent to a change after the last train has gone", (t) => {
  const from = idx("Fullerton", "Red"), to = idx("35th-Bronzeville-IIT", "G"), at = (h, m) => fromChicago(2027, 1, 13, h, m);
  const green = (r) => r.some((x) => x.legs.some((l) => l.pattern.line === "G"));
  assert.ok(green(findRoutes(net, from, to, at(0, 40)))); // the last Green Line trains leave Roosevelt after 1:20
  assert.deepEqual(findRoutes(net, from, to, at(2, 15)), []); // none again until after 4
  assert.ok(findRoutes(net, from, idx("Sox-35th", "Red"), at(2, 15)).length); // the Red Line runs all night
  // At 1:00 the change works for a train leaving now, but not for one leaving at 1:35.
  const routes = findRoutes(net, from, to, at(1, 0)), first = routes[0].legs[0];
  const red = { run: "1", line: "Red", dest: "95th/Dan Ryan", destStation: null, stop: first.pattern.stops[first.from].stop, at: at(1, 35), scheduled: false, delayed: false };
  assert.equal(answer(net, routes, [red], 0, at(1, 0), (x) => findRoutes(net, from, to, x)).kind, "none");
  const t0 = performance.now(); for (let i = 0; i < 50; i++) findRoutes(net, from, to, RUSH + i * 60e3); t.diagnostic(`${((performance.now() - t0) / 50).toFixed(2)} ms a plan`);
});

const { findAddresses, readStreets, readAddress, looksLikeAddress } = await import("../lib/address.ts");
const { placeAt, planKey, doorAt } = await import("../lib/start.ts");
test("addresses are found where the city says they are", async () => {
  const streets = readStreets(JSON.parse(await readFile(new URL("../public/addresses.json", import.meta.url), "utf8")));
  const near = (q, lat, lng, m = 60) => { const [a] = findAddresses(streets, q), p = spotAt(lng, lat); assert.ok(a, q); const d = Math.hypot(a.x - p.x, a.y - p.y); assert.ok(d < m, `${q}: ${Math.round(d)} m out`); return a; };
  const hq = near("3510 S Michigan Ave", 41.83070, -87.62340); // police headquarters, from the city's own list
  near("3510 south michigan avenue, Chicago, IL 60653", 41.83070, -87.62340); near("3510 s mich", 41.83070, -87.62340);
  near("3401 W. Foster Ave.", 41.97558, -87.71361); near("400 S State St", 41.8763, -87.6283, 90);
  assert.equal(findAddresses(streets, "1200 w north ave")[0].label, "1200 W North Ave");
  assert.equal(findAddresses(streets, "6000 N Broadway St")[0].label, "6000 N Broadway");
  assert.deepEqual(findAddresses(streets, "99999 W Lake St"), []); assert.deepEqual(findAddresses(streets, "35"), []);
  assert.ok(looksLikeAddress("35 e 35th") && !looksLikeAddress("35th") && !looksLikeAddress("95th/Dan"));
  assert.deepEqual(readAddress(hq.id), hq); assert.equal(placeAt(net, hq.id).name, "3510 S Michigan Ave"); assert.equal(readAddress("nonsense"), null);
});

test("the walk from the station ends at the address, and reads in walking order", async () => {
  const door = { id: "a", x: 539, y: -5452 }, sox = net.stations[net.byId.get(id("Sox-35th", "Red"))];
  const back = (await walks(door, [sox], disk, true))[sox.id], out = (await walks(door, [sox], disk))[sox.id], end = back.line.at(-1);
  assert.deepEqual(end, [door.x, door.y]); assert.equal(back.metres, out.metres);
  assert.match(back.steps[0].text, /Head east on W 35th St/); assert.match(back.steps.at(-1).text, /Turn left onto S Michigan Ave/);
  const direct = (await walks(sox, [door], disk)).a; // an address as the far end
  assert.ok(Math.abs(direct.metres - out.metres) < 120, `${direct.metres} and ${out.metres}`);
  const next = (await walks({ x: 539, y: -5452 }, [{ id: "b", x: 539, y: -5500 }], disk)).b; assert.ok(next.metres < 70, `${next.metres} m next door`);
});

test("the walk at the far end counts when choosing where to get off", () => {
  const plan = (station, walk, min) => ({ start: { station: "s", walk: 5 }, end: { station, walk }, result: { kind: "go", option: { reach: RUSH + min * 60e3, route: { hassle: 0 } } } });
  const far = plan("far", 13, 20), near = plan("near", 8, 37);
  assert.equal(choose([near, far], null), far); assert.equal(planKey(far), "s>far"); assert.equal(doorAt(far), RUSH + 33 * 60e3);
  assert.equal(choose([plan("far", 20, 20), plan("near", 3, 22)], null).end.station, "near");
});

const motion = await import("../lib/motion.ts"), { trackPoint } = await import("../lib/network.ts");
test("a train is not drawn at a stop it hasn't reached, nor sent on when its reports stop", () => {
  const p = net.patterns.find((q) => q.line === "Blue" && q.dest === "O'Hare"), at = (n) => p.stops.findIndex((s) => net.stations[s.station].name === n), T = RUSH;
  const report = (k, s, secs, when = T) => { const o = trackPoint(p, s, {}), [lng, lat] = toLngLat(o.x, o.y); return { run: "1", line: "Blue", dest: p.dest, destStation: null, nextStop: p.stops[k].stop, nextStation: net.stations[p.stops[k].station].id, at: when, arrives: when + secs * 1e3, lat, lng, delayed: false }; };
  // CTA often puts a train that has just left one stop at the next, three minutes early.
  const k = at("Jefferson Park") + 1, from = p.stops[k - 1].s, to = p.stops[k].s, early = motion.placeReport(net, report(k, to, 180));
  assert.ok(early.vague && early.s0 < (from + to) / 2, `${Math.round(early.s0 - from)} m on`);
  assert.ok(!motion.placeReport(net, report(k, to, 20)).vague); // really arriving
  const real = motion.placeReport(net, report(k, from + 900, 120)); assert.ok(!real.vague);
  assert.equal(motion.better(real, early), real); // a real position is worth more
  const before = motion.placeReport(net, report(k - 1, from, 10)); assert.equal(motion.better(before, early).s0, from);
  // Held at Clark/Lake with no news for three minutes: still there or barely out, not two stations on.
  const c = at("Clark/Lake"), held = motion.placeReport(net, report(c, p.stops[c].s, 30));
  assert.ok(motion.courseAt(held, held.arrives + 180e3) - p.stops[c].s < 400);
});

const { findStations } = await import("../lib/search.ts");
test("stations and streets are found however they're spelled", async () => {
  const first = (q) => findStations(net, q).found[0]?.name, close = (q) => findStations(net, q).close;
  for (const [q, name] of Object.entries({ Ohare: "O'Hare", "o’hare": "O'Hare", "o hare airport": "O'Hare", "china town": "Cermak-Chinatown", clarklake: "Clark/Lake", "95th station": "95th/Dan Ryan" })) { assert.equal(first(q), name, q); assert.ok(!close(q), q); }
  for (const [q, name] of Object.entries({ Ohaer: "O'Hare", Adisson: "Addison", Fulerton: "Fullerton", Rosevelt: "Roosevelt", washinton: "Washington", "merchandice mart": "Merchandise Mart" })) { assert.equal(first(q), name, q); assert.ok(close(q), q); }
  for (const q of ["xyzzy", "44th", "Navy Pier"]) assert.equal(first(q), undefined, q); // no wild guesses, and never a different number
  const streets = readStreets(JSON.parse(await readFile(new URL("../public/addresses.json", import.meta.url), "utf8"))), at = (q) => findAddresses(streets, q)[0]?.label;
  assert.equal(at("1060 w adison st"), "1060 W Addison St"); assert.equal(at("111 s michagan"), "111 S Michigan Ave"); assert.equal(at("500 n xyzzy st"), undefined);
});

const { fullName } = await import("../lib/start.ts");
test("no two stations look the same, and lines can be searched by their full name", () => {
  const seen = new Set(); for (const s of net.stations) for (const l of s.lines) { const k = `${fullName(s)}|${l}`; assert.ok(!seen.has(k), k); seen.add(k); }
  const names = (q) => findStations(net, q).found.map(fullName);
  assert.deepEqual(names("Harlem Forest Park"), ["Harlem (Forest Park branch)"]); assert.deepEqual(names("western ohare"), ["Western (O'Hare branch)"]);
  assert.deepEqual(names("forest park"), ["Forest Park"]); assert.deepEqual(names("Ohare"), ["O'Hare"]);
  for (const l of ["Blue", "Red", "Brown"]) assert.deepEqual(names(`${l} Line`), names(l)); assert.ok(names("Blue Line").length === 33);
  assert.equal(placeAt(net, "40980").name, "Harlem (Forest Park branch)");
  assert.ok(looksLikeAddress("999999 S Wacker Dr"));
});

const { better } = await import("../lib/start.ts");
test("the station never changes by itself while trains keep leaving, and a faster way is offered instead", () => {
  const o = net.byId.get(id("O'Hare", "Blue")), spots = [["Quincy", "Org", 6], ["Clinton", "Blue", 9]], runs = { Quincy: ["Org", 6, 1], Clinton: ["Blue", 7, 4] };
  let key = null, offered = 0, switched = 0; const first = new Set();
  for (let now = RUSH; now < RUSH + 45 * 60e3; now += 20e3) {
    const plans = spots.map(([n, line, walk]) => {
      const st = net.byId.get(id(n, line)), routes = findRoutes(net, st, o, RUSH), leg = routes.find((r) => r.legs[0].pattern.line === line).legs[0], [, every, off] = runs[n];
      const arrivals = Array.from({ length: 20 }, (_, i) => ({ line, run: String(i), at: RUSH + (off + i * every) * 60e3, stop: leg.pattern.stops[leg.from].stop, dest: "", destStation: null, scheduled: false, delayed: false })).filter((a) => a.at > now);
      return { start: { station: net.stations[st].id, walk }, result: answer(net, routes, arrivals, walk, now) };
    });
    const free = choose(plans, null), pick = choose(plans, key), tip = better(plans, pick);
    first.add(free.start.station); if (key && planKey(pick) !== key) switched++; key = planKey(pick);
    if (tip) { offered++; assert.notEqual(tip.plan.start.station, pick.start.station); assert.ok(doorAt(tip.plan) <= doorAt(pick) - 120e3); }
  }
  assert.equal(first.size, 2, "the best station does change over time"); assert.equal(switched, 0); assert.ok(offered > 0);
});
test("the station you're walking to stays on the list", () => {
  const to = id("O'Hare", "Blue"), quincy = net.stations[net.byId.get(id("Quincy", "Org"))];
  for (let d = 0; d <= 500; d += 50) assert.ok(starts(net, { x: quincy.x - d, y: quincy.y }, to, quincy.id).some((s) => s.station === quincy.id), `${d} m`);
  assert.ok(!starts(net, net.stations[net.byId.get(id("Howard", "Red"))], to, quincy.id).some((s) => s.station === quincy.id)); // somewhere else entirely
});

test("after a change, the trip follows the train really due there", () => {
  const q = idx("Quincy", "Org"), hub = idx("Clark/Lake", "Blue"), o = idx("O'Hare", "Blue"), hubId = net.stations[hub].id;
  const routes = findRoutes(net, q, o, RUSH), r = routes.find((x) => x.legs[0].pattern.line === "Org" && x.legs.length === 2 && x.legs[1].pattern.stops[x.legs[1].from].station === hub), [one, two] = r.legs;
  const train = (line, run, leg, min, more = {}) => ({ line, run, at: RUSH + min * 60e3, stop: leg.pattern.stops[leg.from].stop, dest: "", destStation: null, scheduled: false, delayed: false, ...more });
  const org = train("Org", "701", one, 5), go = (list) => answer(net, [r], [org], null, RUSH, undefined, list && { [hubId]: list }).option, mins = (o) => (o.reach - RUSH) / 60e3;
  const plain = go(); assert.deepEqual(plain.links, [null]); assert.equal(plain.reach, org.at + r.total * 1000); // nothing listed: the usual wait, as before
  assert.deepEqual(go([]).links, [null]);
  const there = 5 + one.ride / 60, blue = (m, more) => train("Blue", `1${m}`, two, there + m, more);
  const got = go([blue(1), blue(3), blue(9)]); assert.equal(got.links[0].at, RUSH + (there + 3) * 60e3); // one minute is too tight to change
  assert.ok(Math.abs(mins(got) - (there + 3 + two.ride / 60)) < 1e-6);
  const here = { ...org, at: RUSH + (there + 4) * 60e3 }; // CTA expects this same Orange train at the change four minutes later than usual
  assert.equal(go([here, blue(3), blue(9)]).links[0].at, RUSH + (there + 9) * 60e3);
  assert.equal(go([blue(3, { stop: -1 }), blue(9)]).links[0].at, RUSH + (there + 9) * 60e3); // the other platform
  assert.equal(go([blue(4, { destStation: id("Jefferson Park", "Blue") }), blue(9)]).links[0].at, RUSH + (there + 9) * 60e3); // stops short of O'Hare
  assert.equal(go([blue(4, { scheduled: true })]).links[0].scheduled, true);
});

test("half an address lists every street it could be, with or without the space", async () => {
  const streets = readStreets(JSON.parse(await readFile(new URL("../public/addresses.json", import.meta.url), "utf8"))), labels = (q) => findAddresses(streets, q).map((a) => a.label), wacker = "233 S Wacker Dr";
  for (const q of ["233 s", "233s", "233 S", "233s w"]) assert.ok(looksLikeAddress(q) && labels(q).includes(wacker), q);
  for (const q of ["233s wacker", "233swacker", "233 swacker", "233 s wacker dr"]) assert.equal(labels(q)[0], wacker, q);
  for (const q of ["1st", "2nd", "43rd", "35th", "47th", "95th/Dan"]) assert.ok(!looksLikeAddress(q), q);
});
test("walks keep to named streets when a cut-through saves next to nothing", async () => {
  const w = (await walks({ x: -591, y: -376 }, [net.stations[net.byId.get(id("Clinton", "Blue"))]], disk))[id("Clinton", "Blue")];
  assert.ok(w.steps.length <= 4 && w.steps.every((s) => !/footpath/.test(s.text)), w.steps.map((s) => s.text).join("; ")); assert.ok(w.metres < 680);
  const map = new Streets(); // 400 m round the corner by street, or 283 m straight across the park: that is worth a path
  map.add({ n: ["", "A St", "B St"], e: [[1, 0, 0, 400, 0], [2, 400, 0, 0, 400], [0, 0, 0, 400, 400], [1, 0, 0, -100, 0]] });
  assert.equal(map.ways({ x: -40, y: 0 }, { x: [[400, 400]] }).x.steps.at(-1).text, "Bear left and take the footpath northeast");
});

const { answersNow } = await import("../lib/contact.ts");
test("with no departure listed we say we don't know, and never that none is coming or to set off", () => {
  const h = idx("Howard", "Red"), to = idx("Jackson", "Red"), routes = findRoutes(net, h, to, RUSH), red = routes.find((r) => r.legs[0].pattern.line === "Red"), leg = red.legs[0];
  const base = { line: "Red", dest: "Howard", destStation: net.stations[h].id, scheduled: false, delayed: false, stop: -1 }, inn = [4, 9].map((m, i) => ({ ...base, run: `8${i}`, at: RUSH + m * 60e3 }));
  const a = answer(net, [red], inn, 5, RUSH); assert.equal(a.kind, "none"); assert.deepEqual(a.unsure, { line: "Red", arriving: inn.map((x) => x.at) });
  assert.match(a.reason, /Don't head out yet/); assert.doesNotMatch(a.reason, /no trains|every \d/i);
  assert.deepEqual(answer(net, [red], [], 5, RUSH).unsure.arriving, []);
  assert.deepEqual(answer(net, [...routes].sort((x) => (x === red ? 1 : -1)), inn, 5, RUSH).unsure, { line: "Red", arriving: inn.map((x) => x.at) }); // whichever line would be quicker
  const out = { ...base, run: "90", dest: "95th/Dan Ryan", destStation: null, stop: leg.pattern.stops[leg.from].stop, at: RUSH + 12 * 60e3 };
  assert.equal(answer(net, [red], [...inn, out], 5, RUSH).kind, "go"); // as soon as CTA lists one
  assert.equal(answer(net, [red], [out], 30, RUSH).unsure, undefined); // listed, just too far to walk
  assert.equal(answer(net, [], [], 5, NIGHT).unsure, undefined); // closed for the night by the timetable
});
test("CTA's phone is offered only when a person answers", () => {
  const at = (d, h, m = 0) => answersNow(fromChicago(2027, 1, d, h, m), net.holidays);
  assert.ok(at(13, 7) && at(13, 17, 29)); assert.ok(!at(13, 6, 59) && !at(13, 17, 30) && !at(16, 12) && !at(17, 12) && !at(1, 12));
});

const { received, missed, usable, blind, NOTHING, OLD, EXPIRED } = await import("../lib/fresh.ts");
test("losing contact never looks like an empty timetable", () => {
  const T = RUSH, d = (age, arrivals = [{}]) => ({ mode: "live", at: T, age, stale: false, station: "x", arrivals });
  assert.equal(blind(usable(NOTHING, T), true), null); // still asking
  assert.equal(blind(usable(missed(NOTHING, "offline"), T), true), "offline"); // never had any
  let f = received(NOTHING, d(20e3), T); assert.equal(f.asOf, T - 20e3); assert.equal(usable(f, T).old, false);
  assert.equal(blind(usable(received(NOTHING, d(0, []), T), T), true), null); // fresh and truly empty
  assert.ok(usable(received(NOTHING, d(undefined), T), T).data); // an answer from before ages were sent
  assert.ok(usable(missed(f, "offline"), T).old && usable(missed(f, "offline"), T).data); // offline: warn at once, but keep the times for now
  f = missed(f, "cta"); const at = (ms) => usable(f, T - 20e3 + ms);
  assert.ok(at(OLD - 1).data && !at(OLD - 1).old && blind(at(OLD - 1), false) === null); // one missed update is nothing
  assert.ok(at(OLD).data && at(OLD).old); assert.equal(blind(at(OLD), false), null); assert.equal(blind(at(OLD), true), "cta"); // old list run dry
  assert.equal(at(EXPIRED).data, null); assert.equal(blind(at(EXPIRED), true), "cta"); assert.equal(at(EXPIRED).asOf, T - 20e3);
  const back = received(f, d(0), T + EXPIRED); assert.ok(usable(back, T + EXPIRED).data && !back.failed); // and recovers
  assert.equal(received(back, d(60e3), T + EXPIRED).asOf, back.asOf); // a late, older answer doesn't replace a newer one
  const frozen = received(NOTHING, d(EXPIRED - 5e3), T); for (const s of [0, 4e3, 6e3, 60e3]) assert.match(blind(usable(frozen, T + s), true), /^cta$/); // no "loading" in between
  assert.match(blind(usable(received(NOTHING, d(EXPIRED), T), T), true), /^cta$/); // our server is fine but CTA isn't
});
const { CAUSES } = await import("../lib/fresh.ts");
test("no departures, no answer from CTA, and no connection all read differently", () => {
  const seen = Object.values(CAUSES).flatMap((c) => [c.title, c.detail]); assert.equal(new Set(seen).size, 6);
  for (const s of seen) assert.doesNotMatch(s, /no (trains|departures)|isn't listing/i);
});

const { LINES } = await import("../lib/lines.ts");
test("before anything is typed, every station is on the list, and each can be found by its own name", () => {
  for (const q of ["", " "]) assert.equal(new Set(findStations(net, q).found).size, net.stations.length);
  for (const s of net.stations) assert.ok(findStations(net, s.name).found.includes(s), fullName(s));
  for (const l of new Set(net.stations.flatMap((s) => s.lines))) { const name = LINES[l].name, on = net.stations.filter((s) => s.lines.includes(l)); for (const s of on) assert.ok(findStations(net, `${name} Line`).found.includes(s), `${name}: ${fullName(s)}`); }
});

const { ago } = await import("../lib/fresh.ts");
test("times that are merely old, with nothing failed yet, are not blamed on anyone", () => {
  const f = received(NOTHING, { mode: "live", at: RUSH, age: 0, stale: false, station: "x", arrivals: [] }, RUSH), woke = usable(f, RUSH + 100e3);
  assert.ok(woke.old && woke.failed === null); assert.equal(blind(woke, true), null); assert.equal(blind(usable(missed(f, "leaveby"), RUSH + 100e3), true), "leaveby");
  assert.deepEqual([0, 12e3, 59e3, 61e3, 130e3].map((m) => ago(RUSH, RUSH + m)), ["just now", "12 sec ago", "59 sec ago", "1 min ago", "2 min ago"]);
});

const { closest } = await import("../lib/start.ts");
test("the closest stations are found from anywhere", async () => {
  for (const s of net.stations) assert.ok(closest(net, s).slice(0, 2).some((c) => c.id === s.id), fullName(s)); // standing at each one
  const willis = { x: -591, y: -376 }, list = closest(net, willis); assert.equal(list[0].name, "Quincy"); assert.ok(list.every((c, i) => !i || c.walk >= list[i - 1].walk));
  const real = await walks(willis, list, disk); assert.ok(list.slice(0, 5).every((c) => real[c.id]), "each has a real walk");
  const away = closest(net, spotAt(72.88, 19.08))[0]; assert.ok(away.walk > 30 && away.metres > 1e6); // another country
});

test("the simple map has every line, passing every station", async () => {
  const { stretches } = await import("../lib/map/plain.ts"), all = stretches(net);
  assert.equal(new Set(all.map((s) => s.color)).size, 8); assert.ok(all.some((s) => s.under) && all.some((s) => !s.under));
  for (const s of net.stations) assert.ok(Math.min(...all.flatMap((l) => l.points.map(([x, y]) => Math.hypot(x - s.x, y - s.y)))) < 60, s.name);
});

test("a flood of station requests can't use up the day's calls to CTA", async () => {
  const { allowance } = await import("../lib/server/budget.ts"), may = allowance(1500, 24); let asked = 0;
  for (let s = 0; s < 86400; s++) for (let k = 0; k < 7; k++) if (may(RUSH + s * 1000)) asked++; // all 143 stations every 20 seconds, all day
  const map = 86400 / 18; assert.ok(asked + map < 45_000, `${asked}`);
  assert.ok(may(RUSH + 86400e3 + 60e3), "works again a minute later");
  const calm = allowance(1500, 24); for (let s = 0; s < 3600; s += 20) for (let k = 0; k < 8; k++) assert.ok(calm(RUSH + s * 1000), "ordinary use is never refused");
});
test("requests with made-up extras are turned away", async () => {
  const { only } = await import("../lib/server/query.ts"), at = "https://x.test/api/a";
  assert.equal(only(at), ""); assert.equal(only(`${at}?r=1`), null); assert.equal(only(`${at}?station=40380`, "station"), "40380");
  for (const q of ["?station=40380&r=1", "?r=1&station=40380", "?station=40380&station=40380", "?station=%340380", "?station=40380&"]) assert.equal(only(at + q, "station"), null, q);
});

const { findPlaces, readPlaces, looksLikePlace } = await import("../lib/places.ts");
test("places are found by name, nickname, old name or a near spelling, and sit where they should", async () => {
  const places = readPlaces(JSON.parse(await readFile(new URL("../public/places.json", import.meta.url), "utf8")), net.stations), first = (q) => findPlaces(places, q).found[0]?.label;
  for (const [q, name] of [["soldier field", "Soldier Field"], ["Soldier Field, Chicago", "Soldier Field"], ["soldier field stadium", "Soldier Field"], ["soldierfield", "Soldier Field"], ["sold", "Soldier Field"], ["solder feild", "Soldier Field"], ["navy pier", "Navy Pier"],
    ["wrigley", "Wrigley Field"], ["sears tower", "Willis Tower"], ["the bean", "Cloud Gate"], ["united center", "United Center"], ["art institute", "The Art Institute of Chicago"], ["union station", "Chicago Union Station"], ["comiskey", "Rate Field"], ["msi", "Griffin Museum of Science and Industry"],
    ["mango mango", "Mango Mango Dessert"], ["mango mango china town", "Mango Mango Dessert"], ["au cheval", "Au Cheval"], ["pequods", "Pequod’s Pizzeria"], ["portilos", "Portillo's"]]) assert.equal(first(q), name, q);
  for (const [q, lat, lng] of [["soldier field", 41.8623, -87.6167], ["united center", 41.8807, -87.6742], ["wrigley field", 41.9484, -87.6553], ["navy pier", 41.8916, -87.6054]]) { const [a] = findPlaces(places, q).found, p = spotAt(lng, lat), d = Math.hypot(a.x - p.x, a.y - p.y); assert.ok(d < 200, `${q}: ${Math.round(d)} m out`); assert.deepEqual(readAddress(a.id)?.label, a.label); }
  assert.deepEqual(findPlaces(places, "zzqqxv").found, []); assert.ok(!looksLikePlace("35") && !looksLikePlace("so"));
  assert.match(findPlaces(places, "starbucks 35th").found[0].note, /35|State St/); assert.equal(new Set(findPlaces(places, "field museum").found.map((f) => f.label)).size, findPlaces(places, "field museum").found.length);
  for (const p of places) assert.ok(readAddress(`${p.x},${p.y},${p.name}`), p.name);
});

const journey = await import("../lib/journey.ts");
test("a trip's highlighted stretch runs from station to station, for every number of changes", () => {
  const seen = new Set();
  for (const [a, b] of [[idx("Addison", "Red"), idx("Harrison", "Red")], [idx("Kimball", "Brn"), idx("Harrison", "Red")], [idx("Linden", "P"), idx("Midway", "Org")], [idx("Dempster-Skokie", "Y"), idx("Midway", "Org")], [idx("O'Hare", "Blue"), idx("Dempster-Skokie", "Y")]]) {
    for (const r of findRoutes(net, a, b, RUSH).slice(0, 3)) {
      seen.add(r.legs.length - 1);
      const paths = journey.pathOf(r); assert.equal(paths.length, r.legs.length);
      paths.forEach((p, i) => {
        const line = journey.pieces(p).flatMap((x) => x.points), on = journey.boardAt(net, r.legs[i]), off = journey.leaveAt(net, r.legs[i]);
        assert.ok(p.b > p.a && line.length > 1);
        assert.ok(Math.hypot(line[0][0] - on.x, line[0][1] - on.y) < 60, `starts at ${on.name}`);
        assert.ok(Math.hypot(line.at(-1)[0] - off.x, line.at(-1)[1] - off.y) < 60, `ends at ${off.name}`);
        for (let k = 1; k < line.length; k++) assert.ok(Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]) < 40, "no gaps");
      });
      assert.equal(net.byId.get(journey.boardAt(net, r.legs[0]).id), a); assert.equal(net.byId.get(journey.leaveAt(net, r.legs.at(-1)).id), b);
      const calls = journey.calledAt(net, r); assert.ok(journey.usedAt(net, r).every((s) => calls.includes(s)));
    }
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
  const r = findRoutes(net, idx("Addison", "Red"), idx("Harrison", "Red"), RUSH)[0], on = journey.onPath(journey.pathOf(r)), at = (p, name) => ({ pattern: p, s: p.stops.find((s) => net.stations[s.station].name === name).s });
  const reds = net.patterns.filter((p) => p.line === "Red"), brown = net.patterns.find((p) => p.line === "Brn" && p.stops.some((s) => net.stations[s.station].name === "Belmont"));
  for (const p of reds) { assert.ok(on(at(p, "Fullerton"))); assert.ok(!on(at(p, "Howard"))); assert.ok(!on(at(p, "69th"))); } // both directions, only between your stations
  assert.ok(!on(at(brown, "Belmont")), "another line on the same tracks");
});

test("a started trip has its steps in order, survives a reload, and is dropped when old or damaged", () => {
  const store = new Map(); globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const route = findRoutes(net, idx("Dempster-Skokie", "Y"), idx("Midway", "Org"), RUSH)[0], n = route.legs.length;
  const trip = { route, start: id("Dempster-Skokie", "Y"), walk: 5, end: id("Midway", "Org"), after: 7, step: 1, since: RUSH }, all = journey.steps(trip);
  assert.deepEqual(all.map((s) => s.kind), ["walk", ...route.legs.map(() => "ride"), "walk"]); assert.equal(all.at(-1).to, null);
  assert.equal(journey.steps({ ...trip, walk: null, end: null }).length, n);
  journey.saveTrip(trip);
  assert.deepEqual(journey.loadTrip(net, RUSH + 60e3), trip);
  assert.equal(journey.loadTrip(net, RUSH + 5 * 3600e3), null);
  for (const [k, v] of store) { store.set(k, v.replace(/"step":1/, '"step":99')); assert.equal(journey.loadTrip(net, RUSH), null); store.set(k, "{"); assert.equal(journey.loadTrip(net, RUSH), null); break; }
  journey.saveTrip({ ...trip, aboard: "Y-501" }); assert.equal(journey.loadTrip(net, RUSH).aboard, "Y-501", "still on your train after a reload");
  journey.saveTrip(null); assert.equal(store.size, 0);
  // Only trains on the right line, going far enough, and not gone.
  const leg = route.legs[0], stop = leg.pattern.stops[leg.from].stop, a = (x) => ({ run: "1", line: leg.pattern.line, dest: leg.pattern.dest, destStation: null, stop, at: RUSH + 300e3, scheduled: false, delayed: false, ...x });
  assert.equal(journey.boarding(net, trip, 0, [a({}), a({ at: RUSH - 1 }), a({ line: "Pink" }), a({ stop: 1 })], RUSH).length, 1);
  delete globalThis.sessionStorage;
});

const guide = await import("../lib/guide.ts");
test("walking by eye level: where you are on the way, and the next turn", () => {
  const line = [[0, 0], [100, 0], [100, 50]], w = { metres: 150, minutes: 3, line, steps: [{ text: "Head east", metres: 100, turn: null }, { text: "Turn left", metres: 50, turn: 90 }] };
  const at = guide.along(line, { x: 40, y: 5 }); assert.deepEqual([at.s, at.off, at.left], [40, 5, 110]);
  assert.equal(guide.along(line, { x: 100, y: 500 }).left, 0); assert.ok(guide.along(line, { x: 100, y: 500 }).off > guide.LOST);
  assert.deepEqual(guide.pointAt(line, 120), [100, 20]); assert.deepEqual(guide.pointAt(line, 999), [100, 50]); assert.deepEqual(guide.pointAt(line, -5), [0, 0]);
  assert.equal(guide.nextTurn(w, 150).text, "Head east"); assert.deepEqual(guide.nextTurn(w, 110), { text: "Turn left", turn: 90, metres: 60 }); assert.equal(guide.nextTurn(w, 30), null);
});
test("your train stays yours while you board, and stops are counted down to yours", () => {
  const t = (run, at) => ({ line: "Red", run, at }), a = t("801", 100e3), b = t("802", 500e3);
  const held = guide.hold(null, [a, b], 0); assert.equal(held.id, "Red-801");
  assert.equal(guide.hold(held, [{ ...a, at: 130e3 }, b], 20e3).at, 130e3, "a new time is followed");
  assert.equal(guide.hold(held, [b], 110e3).id, "Red-801", "still boarding just after it's due");
  assert.equal(guide.hold(held, [b], 200e3).id, "Red-802", "missed it: the next one");
  assert.equal(guide.hold(held, [], 200e3), null); assert.equal(guide.hold({ id: "Red-802", at: 500e3 }, [a, b], 0).id, "Red-802", "one you picked yourself");
  assert.equal(guide.hold(held, [b], 0).id, "Red-802", "withdrawn long before it was due");
  const leg = findRoutes(net, idx("Addison", "Red"), idx("Harrison", "Red"), RUSH)[0].legs[0], left = (name) => guide.stopsLeft(net, leg, id(name, "Red"));
  assert.equal(left("Harrison"), 1); assert.equal(left("Jackson"), 2); assert.equal(left("Belmont"), leg.to - leg.from); assert.equal(left("Roosevelt"), 0); assert.equal(left("Howard"), null); assert.equal(guide.stopsLeft(net, leg, undefined), null);
  assert.equal(guide.getsThere("Red-801", [a, b], 0), 100e3); assert.equal(guide.getsThere("Red-803", [a, b], 0), null);
});
test("a followed train lists its next stops in order, up to where its run ends", async () => {
  at(RUSH); const { trains } = await sampleSource.trains(); let seen = 0;
  for (const r of trains) {
    const list = guide.nextStops(net, r, RUSH); if (!list.length) continue; seen++;
    assert.equal(list[0].id, r.nextStation); assert.ok(list[0].sure && list.slice(1).every((x) => !x.sure));
    for (let i = 1; i < list.length; i++) assert.ok(list[i].at > list[i - 1].at);
    if (r.destStation && list.some((x) => x.id === r.destStation)) assert.equal(list.at(-1).id, r.destStation);
  }
  mock.timers.reset(); assert.ok(seen > trains.length * 0.9);
});
test("every danger says who to tell, and the serious ones say to call 911", async () => {
  const { DANGERS } = await import("../lib/safety.ts");
  assert.equal(new Set(DANGERS.map((d) => d.id)).size, DANGERS.length);
  for (const d of DANGERS) { assert.ok(d.steps.length > 1); if (d.level !== "later") assert.match(d.steps.join(" "), /911/, d.title); }
});
test("where a walk doubles back, you stay on the side you're walking", () => {
  const line = [[0, 0], [100, 0], [100, 8], [0, 8]], here = { x: 60, y: 5 };
  assert.ok(guide.along(line, here).s > 100); // a shaky location is nearer the way back
  const kept = guide.along(line, here, 55); assert.ok(Math.abs(kept.s - 60) < 1); assert.ok(Math.abs(kept.off - 5) < 1e-9);
  assert.ok(guide.along(line, { x: 60, y: 8 }, 145).s > 100);
});
test("the walk on screen stays put while you're on it, and changes once you leave it", () => {
  const walk = (line) => ({ line, metres: 0, minutes: 1, steps: [] }), kept = walk([[0, 0], [0, 300]]), fresh = walk([[0, 120], [0, 300]]);
  assert.equal(guide.keepWalk(null, fresh, { x: 0, y: 120 }), fresh);
  assert.equal(guide.keepWalk(kept, fresh, { x: 9, y: 120 }), kept);
  assert.equal(guide.keepWalk(kept, null, null), kept); // the way is being looked up again
  assert.equal(guide.keepWalk(kept, fresh, { x: 150, y: 120 }), fresh);
});
test("two trains that touch are always noticed, also where lines join and split", (t) => {
  const on = (p, s) => { const i = Math.max(0, Math.min(p.n - 2, Math.floor(s / p.step))), u = s / p.step - i, dx = p.x[i + 1] - p.x[i], dy = p.y[i + 1] - p.y[i], l = Math.hypot(dx, dy) || 1, lane = p.line === "Red" ? 2.3 : 2.3 + 4.3 * p.wide[i]; // each on its own side, as the map draws them
    return { x: p.x[i] + dx * u + (dy / l) * lane, y: p.y[i] + dy * u - (dx / l) * lane, cx: p.x[i], cy: p.y[i], dx: dx / l, dy: dy / l, under: p.under[i] }; };
  const body = (tr) => { const L = trainLength(tr.pattern), out = []; for (let d = -L / 2; d <= L / 2 + 0.1; d += L / 16) out.push(on(tr.pattern, tr.s + d)); return out; };
  let checked = 0, joins = 0; const missed = new Map();
  for (const p of net.patterns) for (const q of net.patterns) {
    if (p.index >= q.index || p.line === q.line) continue;
    if ([p, q].some((r) => r.line === "Red") && [p, q].some((r) => r.dest === "Kimball")) continue; // north of Belmont, Brown goes over Red on a flyover
    for (let s = 200; s < p.len - 200; s += 60) {
      const a = on(p, s), o = projectOnTrack(q, a.cx, a.cy, 0, q.len); if (o.off > 40) continue;
      for (const shift of [-110, -80, -50, -20, 20, 50, 80, 110]) {
        const A = { pattern: p, s }, B = { pattern: q, s: Math.max(120, Math.min(q.len - 120, o.s + shift)) }, x = body(A), y = body(B);
        if (!x.some((c) => y.some((d) => c.under === d.under && Math.hypot(c.x - d.x, c.y - d.y) < 2 && c.dx * d.dx + c.dy * d.dy > 0.5))) continue;
        checked++; if (o.off > 6) joins++;
        const [r] = queues([A, B]), [r2] = queues([B, A]); if (!r || r.room >= 0 || r2?.ahead !== r.ahead) missed.set(`${p.line} ${q.line}`, (missed.get(`${p.line} ${q.line}`) ?? 0) + 1);
      }
    }
  }
  t.diagnostic(`${checked} touching pairs, ${joins} of them at a join or split`);
  assert.ok(checked > 1000 && joins > 20); assert.deepEqual([...missed], []);
});
test("a wrong turn is told from a shaky signal", () => {
  const line = [[0, 0], [0, 400]];
  assert.equal(guide.strayed(line, { x: 20, y: 200, within: 10 }), false);
  assert.equal(guide.strayed(line, { x: 45, y: 200, within: 10 }), true);
  assert.equal(guide.strayed(line, { x: 45, y: 200, within: 40 }), false); // the phone itself isn't sure
  assert.equal(guide.strayed(line, { x: 45, y: 390, within: 10 }), false); // at the door
  assert.equal(guide.strayed(line, { x: 900, y: 200, within: 10 }), false); // planning from somewhere else
});
test("no walk downtown goes down a garage ramp or along a road under Wacker", async (t) => {
  const { forCars } = await import("../lib/walk.ts");
  assert.ok(forCars("Grant Park North Garage (Entrance)") && forCars("W Lower Wacker Service Dr") && !forCars("W Wacker Dr") && !forCars("N Garland Ct"));
  const near = net.stations.filter((s) => Math.hypot(s.x, s.y) < 900), bad = new Map(); let n = 0;
  for (let x = -700; x <= 900; x += 130) for (let y = -900; y <= 900; y += 130) {
    const to = near.toSorted((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)).slice(0, 2);
    for (const w of Object.values(await walks({ x, y }, to, disk))) { n++; for (const s of w.steps) if (forCars(s.text)) bad.set(s.text, `${x},${y}`); }
  }
  t.diagnostic(`${n} walks`); assert.ok(n > 300);
  assert.deepEqual([...bad].filter(([, at]) => at !== "80,530"), []); // down on the riverfront there the lower road is the only way out
});
test("walks keep to the sidewalk, and to the street where none is mapped", async (t) => {
  const { pave, measure } = await import("../lib/sidewalk.ts"), street = [[0, 0], [100, 0], [100, 100]], names = ["A St", "B St"];
  // A sidewalk 8 m north of A St, a marked crossing over B St, then a sidewalk 8 m east of B St.
  const side = { f: [], e: [[0, 0, 16, 184, 0], [1, 184, 16, 32, 0], [0, 216, 16, 0, 184]] };
  const got = pave(street, names, [side], []); assert.equal(got.cross.length, 1);
  assert.ok(got.line.some((p) => p[0] === 92 && p[1] === 8) || got.line.some((p) => p[0] === 108 && p[1] === 8), JSON.stringify(got.line));
  assert.equal(pave(street, names, [{ f: [], e: [] }], []), null);
  // Across the city: about the same length, and the steps add up to the walk.
  let n = 0, most = 0;
  for (const [i, s] of net.stations.entries()) for (const far of [300, 800]) {
    const spot = { x: s.x + Math.cos(i) * far, y: s.y + Math.sin(i) * far }, now = (await walks(spot, [s], disk))[s.id]; if (!now) continue; n++;
    assert.ok(Math.abs(measure(now.line) - now.metres) < 2 && Math.abs(now.steps.reduce((a, x) => a + x.metres, 0) - now.metres) < 5, s.name); assert.ok(now.steps.every((x) => x.metres >= 0));
    assert.ok(now.cross, `${s.name} has sidewalks`); most = Math.max(most, now.metres);
  }
  t.diagnostic(`${n} walks, longest ${most} m`); assert.ok(n > 270);
});
