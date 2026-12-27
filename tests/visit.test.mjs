import test from "node:test";
import assert from "node:assert/strict";
import { visitUrl } from "../lib/visit.ts";

const site = "https://leaveby.example";
test("a visit is counted without anything after the address", () => {
  assert.equal(visitUrl(`${site}/`), `${site}/`);
  assert.equal(visitUrl(`${site}/?to=1+Main+St&lat=41.8#home`), `${site}/`);
});
test("a short ref says where the link was posted", () => {
  assert.equal(visitUrl(`${site}/?ref=tiktok`), `${site}/from/tiktok`);
  assert.equal(visitUrl(`${site}/?utm_source=x&ref=LinkedIn`), `${site}/from/linkedin`);
});
test("anything else in ref is ignored", () => {
  for (const bad of ["", "a", "1+Main+St", "me@mail.com", "../x", "x".repeat(40), "41.88"]) assert.equal(visitUrl(`${site}/?ref=${bad}`), `${site}/`);
});
