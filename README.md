# Leaveby

A 3D map of Chicago's 'L' that tells you when to leave. It shows live trains when a CTA key is set, and clearly labelled **sample trains** when it isn't.
"Leaveby" is a working name; it has not been checked against trademarks or web addresses.

## Try it, even if you're not in Chicago

Open **https://leaveby-lac.vercel.app** on a phone or computer. There's nothing to install and no account.

1. Press **Plan a trip**.
2. Under **Starting from**, choose **Somewhere else** and type a place from the table. ("My location" only works in Chicago.)
3. Under **Going to**, type the other one and pick it from the list.
4. Press **Find my train**.

| Trip | Starting from | Going to |
| --- | --- | --- |
| Willis Tower to a Cubs game at Wrigley Field | `233 S Wacker Dr` | `1060 W Addison St` |
| Art Institute to a White Sox game | `111 S Michigan Ave` | `333 W 35th St` |
| O'Hare airport to Millennium Park | `O'Hare` | `201 E Randolph St` |
| Midway airport to Willis Tower | `Midway` | `233 S Wacker Dr` |
| Navy Pier to Lincoln Park Zoo (a long walk at each end) | `600 E Grand Ave` | `2001 N Clark St` |

Then try these:

- Only your own route stays in colour on the map. Tap the **small map** to see the whole trip.
- Tap **Start** to be taken through it one step at a time: walk, each train, walk.
- Tap the **walking person** for directions on foot, and **Show on map** to see them.
- Tap the **two arrows** for the trip back.
- Tap a **train** to ride along with it, or a **station** to see what's coming.
- Drag to move the map. To look around, twist two fingers on a phone, swipe sideways with two fingers on a trackpad, or drag with the right mouse button.

Place names work too: try `Soldier Field` or `Navy Pier`. The trains are live and all times are Chicago time, so late at night there
you'll see fewer of them: only the Red and Blue lines run all night.

Found something odd or confusing? Send a screenshot and say what you expected.

## Open it on your own computer

You need Node 24 or newer. In Terminal, inside this folder:

    npm install        (first time only)
    npm run build      (first time, and after any change)
    npm start

Then open http://localhost:3210. Press Ctrl-C in Terminal to stop it. While changing code, use `npm run dev` instead.

## Switch from sample to live trains

1. Read CTA's developer terms: https://www.transitchicago.com/developers/terms/
2. Fill in the form at https://www.transitchicago.com/developers/traintrackerapply/ (name, address, email, phone, a line about the project). The key is free.
3. Copy `.env.example` to a new file called `.env.local` and paste the key after `CTA_TRAIN_API_KEY=`.
4. Stop and start the app. The yellow "Sample trains" label turns into "Live".

Keep the key private: it stays on the server and is never sent to the browser. The live connection was checked against CTA's own
Train Tracker pages on 24 Dec 2026 (all eight lines, Clark/Lake and Fullerton boards).

There is no crowding in CTA's train feeds (checked 24 Dec 2026), so the app
shows how busy a station *usually* is instead (`lib/busy.ts`): a year of entry counts from the City of Chicago data portal, saved in
`lib/busy.json`. Refresh it now and then with `node scripts/build-busy.mjs`. It counts people entering, not people changing trains.

Service alerts come from CTA's separate Customer Alerts feed, which needs no key. They are fetched at most once a minute and shared by
everyone. "Running normally" needs both the train times and the alerts to look clear; if the alerts can't be reached, the app says so.
CTA's severity numbers don't separate delays from station news, so `lib/server/alerts.ts` sorts alerts by wording and start time.

Riders can tell each other what's happening on a train or at a station (phone app only; `lib/reports.ts`, `lib/server/reports.ts`). They pick
from a fixed list, with no free text, photos or descriptions of people. A report lasts 15 minutes unless someone confirms it, and ends when two
riders, or the one who sent it, say it's over. Nobody checks reports, and the app says so. A live server needs a shared Redis store
(`KV_REST_API_URL` and `KV_REST_API_TOKEN`); without one, sharing stays switched off. While testing, reports are kept in memory.

Trips go from where you are, or from a station you pick, to any station (`lib/start.ts`). The browser's location is turned into up to three
stations worth walking to, and the one that gets you there first wins. The walk is measured along Chicago's street grid at an easy pace; it
doesn't know about rivers, expressways or station entrances. The position stays in the page: the server only sees which stations were looked up.
Starting from a station shows minutes to the train, because there is no walk to count. Home and Work are optional shortcuts (`lib/trip.ts`).

"Leave in" allows for the walk plus 2 spare minutes (`SPARE` in `lib/plan.ts`), because trains sometimes come earlier than predicted. A train
you can only just reach is still offered, as "Leave now".

Routes steer around trouble (`toAvoid` in `lib/alerts.ts`): a delayed line counts as 5 minutes worse, a suspended one as 40, and closed
stations aren't used for changes. CTA describes the affected stretch only in prose, so lines are marked down rather than ruled out.

## How it fits together

| Part | Where |
| --- | --- |
| The one switch between sample and live | `lib/server/source.ts` (`sample.ts`, `cta.ts` behind the `TrainSource` interface in `lib/types.ts`) |
| Answers for the browser | `app/api/trains`, `app/api/arrivals` |
| Keeping trains on the rails between updates | `lib/motion.ts`, `lib/map/transit-map.ts` |
| Drawing tracks, stations, trains | `lib/map/rail-layer.ts` |
| Shadows, reflections, fog and other light on the city | `lib/map/city-layer.ts`, `lib/map/light.ts`, `lib/map/textures.ts` |
| "Leave in 4 min" | `lib/plan.ts` |
| Screens | `components/` |

One answer is shared by every visitor for about 20 seconds. Train positions use roughly 4,800 of CTA's 100,000 daily calls; station
boards add more only for stations people are looking at. The limiter in `cta.ts` stops at 45,000 calls, but counts per server: on a host that runs
several copies at once, move that count and the shared answers into shared storage before a public launch.

Room is left for rider reports, alerts and reliability history (all would hang off the same snapshot), but none is built.

## Checks

    npm test                                         logic, planning, placement on the tracks
    npm run typecheck
    node scripts/measure.mjs desktop --only=speed    real frame rate and load time (also: phone, phone-slow)
    node scripts/measure.mjs phone --only=motion     do trains ever jump or go backwards?

The light effects read shapes from inside MapLibre, which can move in a new version. If that happens the plain map shows
instead and the browser console says "effects off", so look for that after updating `maplibre-gl`. Slow devices step the effects down by themselves.

## Refreshing the timetable

The sample trains and station list come from CTA's timetable valid 11 Dec 2026 to 28 Feb 2027. To refresh: download and unzip
https://www.transitchicago.com/downloads/sch_data/google_transit.zip, export `railway=subway|light_rail` ways for Chicago from
https://overpass-turbo.eu with `out tags geom` as JSON, then run
`node scripts/build-network.mjs <unzipped folder> <rail.json>` and `node scripts/check-tracks.mjs <rail.json>`.

## Credits and rules

- Data provided by Chicago Transit Authority, under its developer licence. Not affiliated with or endorsed by CTA. Don't add CTA logos or
  maps, or put "CTA", "Train Tracker" or "official" at the start of the name. CTA's terms don't mention ads: ask before running any.
- Station entry counts: Chicago Transit Authority, through the City of Chicago data portal.
- Walking directions (`lib/walk.ts`) are worked out in the browser from `public/walk/`: Chicago's streets and paths within walking distance of an 'L'
  station, cut into one-kilometre squares by `scripts/build-walk.mjs`. They come from OpenStreetMap, so those files are under the ODbL too. The page only
  fetches the squares around you, so the server can tell roughly which neighbourhood you're in, but never your position.
- Addresses (`lib/address.ts`) are looked up in the browser in `public/addresses.json`, made by `scripts/build-addresses.mjs` from the City of Chicago's
  street centre lines (data.cityofchicago.org, dataset pr57-gg9e, provided as is). Nothing typed is sent anywhere. Suburbs aren't included.
- Places (`lib/places.ts`) are looked up in the browser in `public/places.json`, made by `scripts/build-places.mjs` from OpenStreetMap, so that file is
  under the ODbL too. Places to eat come from the City of Chicago's active business licenses (dataset r5kz-chrr), minus those its food inspectors
  (4ijn-s7e5) found out of business. A place is one point, not its entrance, so the last bit of the walk can differ. Very large parks are left out.
  It's a snapshot (December 2026): rebuild it every few months. Google's Places can't be used here: its terms forbid showing them on a map that isn't Google's.
- Map: OpenFreeMap, © OpenMapTiles, data from OpenStreetMap. The on-screen credit must stay. Track positions in `public/network.json`
  are adjusted using OpenStreetMap, so that file is shared under the ODbL.
- Fonts: Big Shoulders and Instrument Sans (SIL Open Font License).
