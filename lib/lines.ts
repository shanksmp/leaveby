import type { LineId } from "./types";

// Colours are the ones CTA publishes for developers. `ink` is the readable text colour on top.
export const LINES: Record<LineId, { name: string; color: string; ink: string; cars: number }> = {
  Red: { name: "Red", color: "#c60c30", ink: "#fff", cars: 8 },
  Blue: { name: "Blue", color: "#00a1de", ink: "#04222e", cars: 8 },
  Brn: { name: "Brown", color: "#62361b", ink: "#fff", cars: 8 },
  G: { name: "Green", color: "#009b3a", ink: "#fff", cars: 6 },
  Org: { name: "Orange", color: "#f9461c", ink: "#1d0a04", cars: 8 },
  P: { name: "Purple", color: "#522398", ink: "#fff", cars: 6 },
  Pink: { name: "Pink", color: "#e27ea6", ink: "#2b0b19", cars: 4 },
  Y: { name: "Yellow", color: "#f9e300", ink: "#2a2600", cars: 2 },
};
export const LINE_IDS = Object.keys(LINES) as LineId[];
export const lineName = (l: LineId) => `${LINES[l].name} Line`;
