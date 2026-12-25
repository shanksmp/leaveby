// One flat coordinate system shared by the server, the browser and the data builder.
// Units are "model metres" east/north of the middle of the Loop, taken from the same
// Web Mercator projection the map uses, so tracks line up with streets exactly.
export const ORIGIN = { lng: -87.6298, lat: 41.8819 };

const EARTH = 40075016.686;
const mercX = (lng: number) => (180 + lng) / 360;
const mercY = (lat: number) =>
  (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;

export const ORIGIN_MERC = { x: mercX(ORIGIN.lng), y: mercY(ORIGIN.lat) };
/** Size of one metre, in Web Mercator units, at the origin's latitude. */
export const METRE = 1 / (EARTH * Math.cos((ORIGIN.lat * Math.PI) / 180));

export function toModel(lng: number, lat: number): [number, number] {
  return [(mercX(lng) - ORIGIN_MERC.x) / METRE, (ORIGIN_MERC.y - mercY(lat)) / METRE];
}

export function toLngLat(x: number, y: number): [number, number] {
  const mx = ORIGIN_MERC.x + x * METRE;
  const my = ORIGIN_MERC.y - y * METRE;
  const lat = (360 / Math.PI) * Math.atan(Math.exp(((180 - my * 360) * Math.PI) / 180)) - 90;
  return [mx * 360 - 180, lat];
}
