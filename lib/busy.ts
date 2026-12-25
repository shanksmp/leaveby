import raw from "./busy.json";
import { dayKind } from "./chicago";

const DAYS = ["weekdays", "Saturdays", "Sundays and holidays"];
// People entering in a day. The same steps for every kind of day, so a station can be busy on weekdays and quiet on Sundays.
const STEPS: [number, string][] = [[7000, "Usually very busy"], [3500, "Usually busy"], [1000, "Usually steady"], [0, "Usually quiet"]];

export type Busy = { level: 1 | 2 | 3 | 4; label: string; detail: string };
const about = (n: number) => { const to = n >= 1000 ? 100 : 50; return Math.max(to, Math.round(n / to) * to).toLocaleString("en-US"); };

/** How busy a station usually is on this kind of day. A yearly average, not what is happening now. Null if there are too few counts. */
export function usuallyBusy(station: string, now: number, holidays: Record<string, number>): Busy | null {
  const kind = dayKind(now, holidays), people = (raw.stations as Record<string, (number | null)[]>)[station]?.[kind];
  if (people == null) return null;
  const i = STEPS.findIndex(([from]) => people >= from);
  return { level: (4 - i) as Busy["level"], label: `${STEPS[i][1]} on ${DAYS[kind]}`, detail: `About ${about(people)} people enter in a day. A yearly average, not live.` };
}
