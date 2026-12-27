// Turns named places in OpenStreetMap (stadiums, museums, parks, hospitals, schools...) and the city's list of places to eat into one small file:
//   public/places.json   for each place: [name, x, y, what and where it is, other names, how well known (0 to 3)]
// Usage: node scripts/build-places.mjs <folder>, which holds
//   osm-*.json              Overpass answers, asked with "out tags bb center"
//   city-licenses.json      active food and liquor licenses, data.cityofchicago.org/resource/r5kz-chrr.json
//   city-inspections.json   food inspections, newest first, data.cityofchicago.org/resource/4ijn-s7e5.json
// Derived from OpenStreetMap, so this file is under the Open Database License like the original.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toModel } from "../lib/geo.ts";
const dir = process.argv[2], WIDE = 1800; // metres: one point can't stand for a park this long, so it's left out

/** Names people use that the map doesn't have. */
const ALSO = {
  "Soldier Field": "Bears stadium", "Wrigley Field": "Cubs stadium", "Rate Field": "Guaranteed Rate Field, White Sox stadium, Sox Park, Comiskey Park", "United Center": "Bulls stadium, Blackhawks stadium",
  "360 Chicago": "John Hancock Center, Hancock Tower", "Cloud Gate": "The Bean", "Griffin Museum of Science and Industry": "MSI", "Illinois Institute of Technology": "IIT", "Museum of Contemporary Art": "MCA", "Willis Tower": "Sears Tower, Skydeck",
};
const KIND = { attraction: "Attraction", museum: "Museum", zoo: "Zoo", aquarium: "Aquarium", gallery: "Gallery", artwork: "Artwork", viewpoint: "Viewpoint", hotel: "Hotel", hostel: "Hostel", theme_park: "Attraction", stadium: "Stadium", park: "Park", garden: "Garden",
  sports_centre: "Sports center", beach_resort: "Beach", marina: "Harbor", golf_course: "Golf course", ice_rink: "Ice rink", bowling_alley: "Bowling", theatre: "Theater", arts_centre: "Arts center", cinema: "Movie theater", hospital: "Hospital", university: "University",
  college: "College", library: "Library", conference_centre: "Convention center", events_venue: "Event venue", exhibition_centre: "Convention center", music_venue: "Music venue", concert_hall: "Concert hall", nightclub: "Nightclub", marketplace: "Market", courthouse: "Courthouse",
  townhall: "City hall", school: "School", planetarium: "Planetarium", casino: "Casino", community_centre: "Community center", restaurant: "Restaurant", fast_food: "Restaurant", food_court: "Food court", cafe: "Cafe", ice_cream: "Ice cream", bar: "Bar", pub: "Bar", biergarten: "Bar", bakery: "Bakery", confectionery: "Sweets", coffee: "Cafe", deli: "Deli", supermarket: "Supermarket", place_of_worship: "Place of worship", mall: "Shopping mall", department_store: "Store" };
const SHORT = { North: "N", South: "S", East: "E", West: "W", Street: "St", Avenue: "Ave", Boulevard: "Blvd", Drive: "Dr", Road: "Rd", Place: "Pl", Court: "Ct", Parkway: "Pkwy", Lane: "Ln", Terrace: "Ter" };
const short = (n) => n.split(" ").map((w, i, a) => (i === 0 || i === a.length - 1 ? SHORT[w] ?? w : w)).join(" ");
const same = (s) => s.toLowerCase().replace(/^the /, "").replace(/[^a-z0-9]/g, "");

const GREEK = new RegExp(`^((alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|omicron|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)( |$)){2,4}$`, "i"), FOOD = /^(Restaurant|Food court|Cafe|Ice cream|Bar|Bakery|Sweets|Deli)$/;
const all = [];
for (const f of readdirSync(dir).filter((f) => /^osm-.*\.json$/.test(f))) for (const e of JSON.parse(readFileSync(join(dir, f), "utf8")).elements) {
  const t = e.tags, at = e.center ?? e, name = t.name.trim(), known = !!(t.wikidata || t.wikipedia), b = e.bounds;
  if (at.lat === undefined || name.length < 3 || name.length > 70 || /pick-up|drop-off|parking/i.test(name) || t.highway || t.parking || t.place || /^(private|no)$/.test(t.access ?? "") && !known) continue;
  if (/CTA|Chicago Transit/.test(`${t.network} ${t.operator} ${name}`) || t.station === "subway" || t.amenity === "bus_station") continue; // the stations we already list
  const greek = GREEK.test(name); // fraternity and sorority houses, which people do visit by name
  if (!greek && /^(house|apartments|residential|terrace|dormitory|industrial)$/.test(t.building ?? "") && !(t.tourism || t.amenity || t.leisure)) continue; // people's homes
  if (/^(memorial|tomb|aircraft|heritage|district|place|ruins)$/.test(t.historic ?? "") && !(t.tourism || t.amenity || t.leisure || (t.building && known))) continue;
  const train = t.railway === "station" || t.building === "train_station", kind = greek ? "Fraternity or sorority" : train ? "Train station" : KIND[t.tourism] ?? KIND[t.amenity] ?? KIND[t.leisure] ?? KIND[t.shop] ?? (t.natural === "beach" ? "Beach" : t.building ? "Building" : "Landmark");
  const [x, y] = toModel(at.lon, at.lat).map(Math.round), size = b ? Math.hypot(...[0, 1].map((i) => toModel(b.maxlon, b.maxlat)[i] - toModel(b.minlon, b.minlat)[i])) : 0;
  if (size > WIDE) continue;
  const where = t["addr:housenumber"] && t["addr:street"] ? `${t["addr:housenumber"].split(/[;,]/)[0]} ${short(t["addr:street"])}` : "Chicago";
  const also = [t.alt_name, t.old_name, t.short_name, t.official_name, ALSO[name]].filter(Boolean).join(";").split(/\s*[;,]\s*/).filter((a) => a && same(a) !== same(name));
  const rank = (known ? 1 : 0) + (/^(attraction|museum|zoo|aquarium|viewpoint|theme_park)$/.test(t.tourism ?? "") || t.leisure === "stadium" || train || ALSO[name] ? 1 : 0) + (ALSO[name] ? 1 : 0);
  all.push({ name, x, y, note: `${kind}, ${where}`, also: [...new Set(also)], rank: greek || FOOD.test(kind) ? 0 : rank, size, homed: where !== "Chicago", food: FOOD.test(kind) });
}
// ---------- places to eat and drink ----------
// The city knows which are licensed today and exactly where; OpenStreetMap knows what people call them.
const city = (f) => JSON.parse(readFileSync(join(dir, `city-${f}.json`), "utf8")), addr = (a) => a.toUpperCase().replace(/^(\d+)-\d+/, "$1").replace(/^(\d+(?: 1\/2)? [NSEW] .*? (?:ST|AVE|BLVD|DR|RD|PL|CT|PKWY|LN|TER|HWY|PLZ|SQ|WAY)|\d+(?: 1\/2)? [NSEW] BROADWAY)\b.*$/, "$1").trim();
const caps = (s) => s.toLowerCase().replace(/(^|[\s(&/.-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(Bbq|Ii|Iii|Usa|Nyc|Llc|Rl|Dmk)\b/g, (w) => w.toUpperCase());
const tidy = (n) => { const t = n.replace(/\s+/g, " ").replace(/\s*#\s*\w+.*$/, "").replace(/[,\s]+(l\.?l\.?c|inc|corp|ltd|co|incorporated|corporation|limited)\.?$/i, "").replace(/[,\s]+(l\.?l\.?c|inc|corp|ltd)\.?$/i, "").replace(/\s+\d{3,}$/, "").trim(); return t === t.toUpperCase() || t === t.toLowerCase() ? caps(t) : t; };
const PLAIN = new Set(["the", "restaurant", "cafe", "coffee", "grill", "bar", "pizza", "pizzeria", "chicago", "and", "of", "kitchen", "food", "el", "la", "los", "taqueria", "house"]);
const bits = (n) => n.normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), alike = (a, b) => { const p = bits(a), q = bits(b), k = p.filter((w) => !PLAIN.has(w)), l = q.filter((w) => !PLAIN.has(w)); return p.join("") === q.join("") || (k.length > 0 && l.length > 0 && (k.every((w) => l.includes(w)) || l.every((w) => k.includes(w)))); };
const last = new Map(); for (const r of city("inspections")) { const k = addr(r.address); if (!last.has(k)) last.set(k, []); const l = last.get(k); if (!l.some((o) => alike(o.name, r.aka_name || r.dba_name))) l.push({ name: r.aka_name || r.dba_name, type: r.facility_type ?? "", gone: /^(Out of Business|Business Not Located)$/.test(r.results), x: toModel(+r.longitude, +r.latitude) }); }
const closed = []; for (const l of last.values()) for (const o of l) if (o.gone) closed.push(o);
const osm = all.filter((p) => p.food), used = new Set(), eat = [], off = [];
const cells = () => { const m = new Map(), n = (v) => Math.floor(v / 110); return { // finds what lies within 110 m without looking at everything
  add: (x, y, v) => { const k = `${n(x)},${n(y)}`; if (!m.has(k)) m.set(k, []); m.get(k).push(v); },
  near: (x, y) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => m.get(`${n(x) + i},${n(y) + j}`) ?? [])) }; };
const grid = cells(), eats = cells(), shutdown = cells(); for (const p of osm) grid.add(p.x, p.y, p); for (const c of closed) shutdown.add(...c.x, c);
let shut = 0; const AIRPORT = -20000; // inside the airport, past security: no use as a destination
for (const r of city("licenses")) {
  const [x, y] = toModel(+r.longitude, +r.latitude).map(Math.round), at = addr(r.address), full = tidy(r.doing_business_as_name ?? ""), name = full.length > 60 ? full.split(/ \/ |, | - /)[0].slice(0, 60).trim() : full, seen = last.get(at)?.find((o) => alike(o.name, name));
  if (name.length < 2 || /^\d+$/.test(name) || x < AIRPORT) continue;
  if (seen?.gone) { shut++; continue; }
  const act = r.business_activity ?? "", kitchen = /Dining|Prepared Onsite|Preparation|Deli|Restaurant|Liquor on Premises/.test(act) || /restaurant|bakery|tavern|diner|coffee|ice cream/i.test(seen?.type ?? "");
  if (!kitchen || /\b(shell|mobil|exxon|bp|citgo|gas|walgreens|cvs|7-eleven|dollar|sodexo|catering|theat(er|re)|hotel|school)\b/i.test(name)) continue;
  let near = null; for (const p of grid.near(x, y)) { const d = Math.hypot(p.x - x, p.y - y); if (d < 110 && alike(p.name, name) && (!near || d < near.d)) near = { p, d }; }
  if (near) { used.add(near.p); off.push(near.d); }
  const kind = near ? near.p.note.split(",")[0] : /bakery/i.test(`${seen?.type} ${name}`) ? "Bakery" : /Tavern/.test(act) ? "Bar" : /coffee|cafe/i.test(name) ? "Cafe" : "Restaurant", show = near?.p.name ?? name;
  const twin = eats.near(x, y).find((e) => Math.abs(e.x - x) < 60 && Math.abs(e.y - y) < 60 && alike(e.name, show)); if (twin) continue; // one place, several licenses
  const e = { name: show, x, y, note: `${kind}, ${caps(at)}`, also: near && bits(name).join() !== bits(show).join() ? [name] : [], rank: 0, size: 0, homed: true, food: true }; eat.push(e); eats.add(x, y, e);
}
const kept = osm.filter((p) => !used.has(p) && p.x > AIRPORT && !shutdown.near(p.x, p.y).some((c) => Math.hypot(c.x[0] - p.x, c.x[1] - p.y) < 110 && alike(c.name, p.name)));
console.log(`${eat.length} licensed places to eat, ${used.size} of them named by OpenStreetMap; ${kept.length} more only in OpenStreetMap; ${shut} closed and left out`);
off.sort((a, b) => a - b); console.log(`where both know a place, they agree to within ${Math.round(off[off.length >> 1])} m half the time and ${Math.round(off[Math.floor(off.length * 0.95)])} m for 95 in 100`);
const rest = all.filter((p) => !p.food); all.length = 0; all.push(...rest, ...eat, ...kept);

// The same place is often drawn twice, as a building and as a dot. Keep the best known, then the biggest.
const out = [], byName = new Map();
for (const p of all.sort((a, b) => b.rank - a.rank || Number(b.homed) - Number(a.homed) || b.size - a.size)) {
  const key = same(p.name), alikes = byName.get(key) ?? [], twin = alikes.find((o) => Math.hypot(o.x - p.x, o.y - p.y) < (p.food && o.food ? 60 : 700));
  if (twin) twin.also = [...new Set([...twin.also, ...p.also])]; else { out.push(p); byName.set(key, [...alikes, p]); }
}
out.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(new URL("../public/places.json", import.meta.url), JSON.stringify(out.map((p) => [p.name, p.x, p.y, p.note, p.also.join("|"), p.rank])));
console.log(`${out.length} places`);
