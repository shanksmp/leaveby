# Leaveby for iPhone

The phone app. The screens are native; the 3D map is the website's, packed into the app; the trip planner, search and
walking directions are the same `lib/` files the website uses.

    npm install          here, and once in the folder above
    npx expo start --go  then press i for the iPhone simulator, or scan the code with Expo Go on a phone on the same Wi-Fi
    npm run typecheck

Run `npm run map` first, and again after changing anything in `lib/map`.

| Part | Where |
|---|---|
| Everything on screen | `src/App.tsx` |
| Panels and search | `src/ui/` |
| The map, and what the app and the map say to each other | `src/TrainMap.tsx`, `map/page.ts`, `src/map-talk.ts` |
| What the shared code needs from a phone | `src/setup.ts`, `src/host.ts` |

The CTA key is never in the app: it asks the website's server for trains.
