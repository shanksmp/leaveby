// What the app and the map page say to each other.
import type { Guide } from "@/lib/guide";
import type { Kerbs } from "@/lib/walk";
import type { Snapshot } from "@/lib/types";
type Padding = { left: number; right: number; top: number; bottom: number };
type At = { x: number; y: number };

export type MapOrder =
  | { do: "snapshot"; snap: Snapshot } | { do: "ride"; id: string | null } | { do: "mark"; trip: string[]; selected: string | null }
  /** The stretch you'll ride. A pattern goes by its number: the page has its own copy. */
  | { do: "trip"; path: { pattern: number; a: number; b: number }[] | null; calls: string[] }
  | { do: "here"; at: At | null } | { do: "goal"; at: (At & { name: string }) | null } | { do: "walk"; lines: [number, number][][]; kerbs: Kerbs }
  | { do: "show"; points: [number, number][] } | { do: "station"; id: string } | { do: "home"; id: string | null }
  /** Your trip through your own eyes, or null for the map from above. */ | { do: "guide"; guide: Guide | null }
  | { do: "facing"; degrees: number | null }
  | { do: "flat"; flat: boolean } | { do: "padding"; padding: Padding; /** How tall the panel is: the map credits sit just above it. */ sheet: number } | { do: "speed" };

export type MapNews =
  | { kind: "ready" } | { kind: "train"; id: string } | { kind: "station"; id: string } | { kind: "empty" } | { kind: "gone" } | { kind: "slow" }
  | { kind: "picture"; ok: boolean } | { kind: "trouble"; text: string } | { kind: "speed"; frames: number; typical: number; slow: number };
