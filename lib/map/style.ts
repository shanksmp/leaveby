import type { StyleSpecification } from "maplibre-gl";

/** Metres: lower than the tracks, high enough to still look like a city. */
export const LOW = 6;
/** Buildings start to sink at the first of these zooms and are down by the second, so nothing hides the trains up close. */
export const SINK = [15, 16.4] as const;
/** The same for the map library's own buildings. `down`: low at every zoom, as when riding a train. */
export function extrusion(edge: "render_height" | "render_min_height", down: boolean) {
  const full = ["coalesce", ["get", edge], edge === "render_height" ? 5 : 0], low = ["min", full, LOW];
  return (down ? low : ["interpolate", ["linear"], ["zoom"], SINK[0], full, SINK[1], low]) as never;
}

// The city as an architect's plaster model: pale, quiet and unlabelled, so the only strong
// colours on screen are the eight lines.
export const PAPER = "#e6eaea";
const WATER = "#a9c7d1", PARK = "#cfdccd", STREET = "#f8faf9", INK = "#1b2b33";
const FONT = ["Noto Sans Regular"], BOLD = ["Noto Sans Bold"];

export function mapStyle(): StyleSpecification {
  const width = (z10: number, z14: number, z18: number) =>
    ["interpolate", ["exponential", 1.6], ["zoom"], 10, z10, 14, z14, 18, z18] as never;
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      city: {
        type: "vector", url: "https://tiles.openfreemap.org/planet",
        attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://openmaptiles.org">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      },
      walk: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      kerb: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      stations: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    light: { anchor: "map", position: [1.4, 215, 38], color: "#ffffff", intensity: 0.22 },
    sky: {
      "sky-color": "#9fc0cf", "horizon-color": "#eef3f2", "fog-color": "#e3eaea",
      "sky-horizon-blend": 0.7, "horizon-fog-blend": 0.8, "fog-ground-blend": 0.72,
    },
    layers: [
      { id: "land", type: "background", paint: { "background-color": PAPER } },
      {
        id: "green", type: "fill", source: "city", "source-layer": "landcover",
        filter: ["in", ["get", "class"], ["literal", ["grass", "wood"]]], paint: { "fill-color": PARK, "fill-antialias": false },
      },
      { id: "park", type: "fill", source: "city", "source-layer": "park", paint: { "fill-color": PARK, "fill-antialias": false } },
      { id: "water", type: "fill", source: "city", "source-layer": "water", paint: { "fill-color": WATER } },
      {
        id: "street-small", type: "line", source: "city", "source-layer": "transportation", minzoom: 12.5,
        filter: ["in", ["get", "class"], ["literal", ["minor", "tertiary"]]],
        paint: { "line-color": STREET, "line-width": width(0.2, 1.4, 16) },
      },
      {
        id: "path", type: "line", source: "city", "source-layer": "transportation", minzoom: 14,
        filter: ["==", ["get", "class"], "path"],
        paint: { "line-color": "#b9c4bf", "line-width": width(0.3, 0.7, 3), "line-dasharray": [3, 1.5] },
      },
      {
        id: "street-main", type: "line", source: "city", "source-layer": "transportation",
        filter: ["in", ["get", "class"], ["literal", ["secondary", "primary", "trunk"]]],
        layout: { "line-join": "round" }, paint: { "line-color": STREET, "line-width": width(0.7, 3, 26) },
      },
      {
        id: "highway", type: "line", source: "city", "source-layer": "transportation",
        filter: ["==", ["get", "class"], "motorway"],
        layout: { "line-join": "round" }, paint: { "line-color": "#d3dadb", "line-width": width(1.4, 4.5, 30) },
      },
      {
        id: "buildings", type: "fill-extrusion", source: "city", "source-layer": "building", minzoom: 13,
        filter: ["!=", ["get", "hide_3d"], true],
        paint: {
          "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 5], 0, "#eceeed", 60, "#f4f5f3", 250, "#fdfcf8"],
          "fill-extrusion-height": extrusion("render_height", false),
          "fill-extrusion-base": extrusion("render_min_height", false),
          "fill-extrusion-ambient-occlusion-wall-intensity": 0.35, "fill-extrusion-ambient-occlusion-wall-radius": 6,
          "fill-extrusion-opacity": 1,
        },
      },
      {
        id: "area-names", type: "symbol", source: "city", "source-layer": "place", maxzoom: 13.5,
        filter: ["in", ["get", "class"], ["literal", ["suburb", "neighbourhood", "town", "city"]]],
        layout: {
          "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": FONT, "text-size": 11,
          "text-max-width": 7, "symbol-sort-key": ["coalesce", ["get", "rank"], 99], "text-padding": 14,
        },
        paint: { "text-color": "#6d7f86", "text-halo-color": PAPER, "text-halo-width": 1.4 },
      },
      { id: "crossing", type: "fill", source: "kerb", minzoom: 16.5, filter: ["in", ["get", "kind"], ["literal", ["road", "stripe"]]], paint: { "fill-color": ["match", ["get", "kind"], "road", "#aab8bd", "#ffffff"], "fill-antialias": true } },
      {
        id: "walk-edge", type: "line", source: "walk", layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 12, 6, 17, 12, 20, 40] },
      },
      {
        id: "walk-line", type: "line", source: "walk", layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#0b78b6", "line-width": ["interpolate", ["linear"], ["zoom"], 12, 3.2, 17, 6.5, 20, 28] },
      },
      { id: "door", type: "circle", source: "kerb", minzoom: 15.5, filter: ["==", ["get", "kind"], "door"], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 15.5, 4, 20, 13], "circle-color": "#ffffff", "circle-stroke-color": "#0b6fa4", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 15.5, 2, 20, 5], "circle-pitch-alignment": "map" } },
      {
        id: "street-names", type: "symbol", source: "city", "source-layer": "transportation_name", minzoom: 13.5,
        filter: ["in", ["get", "class"], ["literal", ["primary", "secondary", "tertiary", "minor", "trunk"]]],
        layout: {
          "symbol-placement": "line", "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": FONT,
          "text-size": ["interpolate", ["linear"], ["zoom"], 14, 9.5, 17, 12.5, 19, 17], "symbol-spacing": 320, "text-padding": 6,
        },
        paint: { "text-color": "#4d6069", "text-halo-color": "rgba(248,250,249,.92)", "text-halo-width": 1.5 },
      },
      {
        id: "landmarks", type: "symbol", source: "city", "source-layer": "poi", minzoom: 14.2,
        filter: ["all", ["has", "name"], ["in", ["get", "class"], ["literal", ["stadium", "museum", "attraction", "zoo", "park", "college", "library", "theatre", "town_hall"]]], ["<=", ["get", "rank"], ["step", ["zoom"], 8, 15.5, 20, 16.5, 60]]],
        layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": FONT, "text-size": 11, "text-max-width": 8, "symbol-sort-key": ["get", "rank"], "text-padding": 10 },
        paint: { "text-color": "#3f6b4d", "text-halo-color": "rgba(248,250,249,.92)", "text-halo-width": 1.5 },
      },
      {
        id: "door-name", type: "symbol", source: "kerb", minzoom: 16, filter: ["==", ["get", "kind"], "door"],
        layout: { "text-field": "Station entrance", "text-font": BOLD, "text-size": 14, "text-anchor": "bottom", "text-offset": [0, -1.1], "text-allow-overlap": true, "text-max-width": 20 },
        paint: { "text-color": "#0b5f8f", "text-halo-color": "#ffffff", "text-halo-width": 2 },
      },
      {
        id: "station-names", type: "symbol", source: "stations", minzoom: 11.6,
        layout: {
          "text-field": ["get", "name"], "text-font": BOLD,
          "text-size": ["interpolate", ["linear"], ["zoom"], 11.6, 10.5, 15, 13, 17, 15],
          "text-variable-anchor-offset": ["left", [1, 0], "right", [-1, 0], "top", [0, 0.9], "bottom", [0, -0.9]],
          "text-max-width": 9, "symbol-sort-key": ["get", "rank"], "text-padding": 5,
        },
        paint: { "text-color": INK, "text-halo-color": "rgba(255,255,255,.94)", "text-halo-width": 1.8 },
      },
    ],
  };
}
