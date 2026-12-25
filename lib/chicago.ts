// CTA times are "local to Chicago" with no offset, and riders may open the app from anywhere,
// so every clock reading goes through here.
const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago", hourCycle: "h23", weekday: "short",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function chicago(ms: number) {
  const p: Record<string, string> = {};
  for (const { type, value } of fmt.formatToParts(ms)) p[type] = value;
  return {
    date: `${p.year}${p.month}${p.day}`, dow: DAYS.indexOf(p.weekday),
    hour: +p.hour, minute: +p.minute, secs: +p.hour * 3600 + +p.minute * 60 + +p.second,
    y: +p.year, mo: +p.month, d: +p.day,
  };
}
const wall = (ms: number) => { const c = chicago(ms); return Date.UTC(c.y, c.mo - 1, c.d) + c.secs * 1000; };

/** Chicago wall-clock time to a real instant, daylight saving included. */
export function fromChicago(y: number, mo: number, d: number, h = 0, mi = 0, s = 0) {
  const want = Date.UTC(y, mo - 1, d, h, mi, s);
  let guess = want + 6 * 3600e3;
  for (let i = 0; i < 2; i++) guess += want - wall(guess);
  return guess;
}
/** Parses CTA's "2015-04-30T20:23:53" and "20130515 14:11:17". */
export function parseCta(t: string) {
  const m = /^(\d{4})-?(\d\d)-?(\d\d)[T ](\d\d):(\d\d):(\d\d)/.exec(t);
  return m ? fromChicago(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]) : NaN;
}
const clockFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" });
export const clock = (ms: number) => clockFmt.format(ms).replace(/\s?[AP]M$/i, "");
export const clockFull = (ms: number) => clockFmt.format(ms);

/** 0 weekday, 1 Saturday, 2 Sunday or holiday. */
export function dayKind(ms: number, holidays: Record<string, number>) {
  const c = chicago(ms), dow = c.date in holidays ? holidays[c.date] : c.dow;
  return dow === 0 ? 2 : dow === 6 ? 1 : 0;
}
