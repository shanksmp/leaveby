// Works out how busy each station usually is, from CTA's daily entry counts on the City of Chicago data portal.
// Usage: node scripts/build-busy.mjs     (no key needed; run it every few months)
import { readFileSync, writeFileSync } from "node:fs";

const ask = async (params) => {
  const res = await fetch(`https://data.cityofchicago.org/resource/5neh-572f.json?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(60e3) });
  if (!res.ok) throw new Error(`The data portal answered ${res.status}`);
  return res.json();
};
const [{ last }] = await ask({ $select: "max(date) as last" }), to = last.slice(0, 10);
const start = new Date(`${to}T00:00:00Z`); start.setUTCFullYear(start.getUTCFullYear() - 1); start.setUTCDate(start.getUTCDate() + 1);
const from = start.toISOString().slice(0, 10);
const rows = await ask({ $select: "station_id,daytype,sum(rides) as entries,count(*) as days,sum(case(rides>0,1,true,0)) as open", $where: `date>='${from}'`, $group: "station_id,daytype", $limit: 2000 });

const known = new Map(JSON.parse(readFileSync("public/network.json", "utf8")).stations.map((s) => [String(s.id ?? s[0]), s.name ?? s[1]]));
const stations = {}, left = [];
for (const [id, name] of known) {
  // Weekday, Saturday, Sunday or holiday. Closed days don't count, and a station shut for much of the year gets no number.
  const day = ["W", "A", "U"].map((t) => { const r = rows.find((q) => q.station_id === id && q.daytype === t); return r && +r.open >= +r.days / 2 && +r.open >= 20 ? Math.round(+r.entries / +r.open) : null; });
  if (day.some((v) => v !== null)) stations[id] = day; if (day.includes(null)) left.push(name);
}
if (Object.keys(stations).length < known.size * 0.9) throw new Error("Too few stations matched; keeping the old file.");
writeFileSync("lib/busy.json", JSON.stringify({ from, to, stations }) + "\n");
console.log(`${Object.keys(stations).length} of ${known.size} stations, ${from} to ${to}. Without a full set of numbers: ${left.join(", ") || "none"}`);
