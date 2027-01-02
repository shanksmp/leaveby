import test from "node:test";
import assert from "node:assert/strict";
import "./hooks.mjs";
const { told, standing, shareable, detail, carName, LIFE, DOUBT } = await import("../lib/reports.ts");
const { desk, memory, gate, redis } = await import("../lib/server/reports.ts");
const { DANGERS } = await import("../lib/safety.ts");
const A = "a".repeat(24), B = "b".repeat(24), C = "c".repeat(24), D = "d".repeat(24), MIN = 60e3, T0 = 1.8e12;
const noise = (rider, place = "Red-812", car = "8/8") => ({ do: "report", kind: "noise", place, car, rider });

test("only the set choices can be shared", () => {
  assert.ok(told(noise(A)));
  for (const bad of [null, "x", {}, { ...noise(A), kind: "bag" }, { ...noise(A), kind: "he has a red hat" }, { ...noise(A), car: "roof" }, { ...noise(A), car: "5/4" }, { ...noise(A), car: "0/8" }, { ...noise(A), car: "3/7" }, { ...noise(A), car: undefined }, { ...noise(A), rider: "me" }, { ...noise(A), place: "x".repeat(13) }, { do: "vote", id: "r:1", still: true, rider: A }, { do: "vote", id: "a".repeat(32), still: "yes", rider: A }]) assert.equal(told(bad), null);
  assert.deepEqual(Object.keys(told({ ...noise(A), note: "a person in a red hat" })).sort(), ["car", "do", "kind", "place", "rider"]);
  assert.deepEqual([carName(1, 8), carName(3, 8), carName(4, 4)], ["Front car of 8", "Car 3 of 8 from the front", "Last car of 4"]);
  for (const d of DANGERS) assert.equal(shareable(d.id), d.share);
});

test("a report is seen by others, confirmed, and ends", async () => {
  const d = desk(memory());
  const [r] = (await d.tell(noise(A), T0)).reports;
  assert.deepEqual([r.kind, r.place, r.car, r.riders], ["noise", "Red-812", "8/8", 1]);
  assert.match(detail(r, T0 + 3 * MIN), /^Last car of 8\. Reported by 1 rider 3 min ago\.$/);
  assert.equal((await d.tell(noise(B), T0 + MIN)).reports.length, 1, "the same thing told twice is one report");
  assert.equal((await d.list(T0 + 20e3 + MIN)).reports[0].riders, 2);
  const vote = (rider, still, at) => d.tell({ do: "vote", id: r.id, still, rider }, at);
  assert.equal((await vote(B, true, T0 + 9 * MIN)).reports[0].riders, 2, "one rider counts once");
  assert.equal((await vote(C, true, T0 + 10 * MIN)).reports[0].riders, 3);
  assert.equal((await d.list(T0 + 24 * MIN)).reports.length, 1, "kept going by a yes");
  assert.equal((await vote(B, false, T0 + 11 * MIN)).reports.length, 1, "one no isn't enough");
  assert.equal((await vote(D, false, T0 + 11.5 * MIN)).reports.length, 0, "two are");
  assert.equal(await vote(D, true, T0 + 12 * MIN), null, "and it's gone");
});

test("reports fade by themselves, sooner when doubted, and the sender can end one", async () => {
  const f = { id: "x", kind: "fire", place: "40380", car: null, at: T0, by: "a", votes: [] };
  assert.ok(standing(f, T0 + LIFE)); assert.equal(standing(f, T0 + LIFE + 1), null);
  const doubted = { ...f, votes: [{ by: "b", still: false, at: T0 + MIN }] };
  assert.ok(standing(doubted, T0 + DOUBT)); assert.equal(standing(doubted, T0 + DOUBT + 1), null);
  assert.equal(standing({ ...f, votes: [{ by: "a", still: false, at: T0 + MIN }] }, T0 + MIN), null);
  const store = memory(), d = desk(store); await d.tell(noise(A), T0);
  assert.ok(!JSON.stringify(await store.all()).includes(A), "the phone's name is never stored");
  await d.list(T0 + LIFE + MIN); assert.deepEqual(await store.all(), {}, "nothing is kept afterwards");
});

test("one phone can't flood the map", () => {
  const g = gate(4, 0.5); assert.deepEqual([1, 2, 3, 4, 5].map(() => g("a", T0)), [true, true, true, true, false]);
  assert.ok(g("b", T0)); assert.ok(g("a", T0 + 2 * MIN));
});

test("the shared store is asked the way Redis over https expects", async (t) => {
  const asked = []; t.mock.method(globalThis, "fetch", async (to, o) => { asked.push([to, JSON.parse(o.body)]); return Response.json([{ result: ["r:1", "one", "v:1:b", "two"] }, { result: 1 }]); });
  const s = redis("https://store.test", "secret");
  assert.deepEqual(await s.all(), { "r:1": "one", "v:1:b": "two" }); await s.put("k", "v"); await s.drop(["k", "j"]);
  assert.deepEqual(asked.map(([to, c]) => [to, c[0]]), [["https://store.test/pipeline", ["HGETALL", "leaveby:reports"]], ["https://store.test/pipeline", ["HSET", "leaveby:reports", "k", "v"]], ["https://store.test/pipeline", ["HDEL", "leaveby:reports", "k", "j"]]]);
});
