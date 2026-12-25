// CTA's customer service line. Number and hours from transitchicago.com/contact, checked 25 Dec 2026.
import { chicago, dayKind } from "./chicago";

export const CTA_PHONE = "1-888-968-7282";
export const CTA_HOURS = "weekdays, 7am to 5:30pm";
/** Is a person likely to pick up? Holidays count as closed: CTA doesn't say, and a dead line is worse than none. */
export function answersNow(ms: number, holidays: Record<string, number>) {
  const c = chicago(ms), minute = c.secs / 60;
  return dayKind(ms, holidays) === 0 && !(c.date in holidays) && minute >= 7 * 60 && minute < 17 * 60 + 30;
}
