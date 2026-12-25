// CTA Customer Alerts. Needs no key and does not count towards the Train Tracker limit.
// Checked against the real feed on 24 Dec 2026.
import { parseCta } from "../chicago";
import { LINE_IDS } from "../lines";
import type { Alert, AlertKind } from "../types";

const URL_ = `https://www.transitchicago.com/api/1.0/alerts.aspx?outputType=JSON&activeonly=true&routeid=${LINE_IDS.map((l) => l.toLowerCase()).join(",")}`;
const DAY = 86400e3;

type Service = { ServiceType: string; ServiceId: string; ServiceName?: string };
type Raw = {
  AlertId: string; Headline: string | null; ShortDescription: string | null; Impact: string | null; MajorAlert: string;
  EventStart: string | null; EventEnd: string | null; ImpactedService: { Service: Service | Service[] } | null;
};
const list = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const plain = (t: string | null) => (t ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&#0?39;|&[lr]squo;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** Times come as a full time, or as a bare date meaning the whole day. */
const when = (t: string | null, edge: string) => (t ? parseCta(/^\d{4}-?\d\d-?\d\d$/.test(t) ? `${t}T${edge}` : /\d\d:\d\d:\d\d$/.test(t) ? t : `${t}:00`) : NaN);

const TROUBLE = /delay|disrupt|suspen|reroute|bypass|shuttle|single.?track|planned work|no (train )?service|not (running|stopping|operating)|major/i;

// CTA files a line-wide delay and a new station entrance under the same "Special Note" with the same
// severity, so the wording decides. Anything new today that we don't recognise counts as trouble:
// better one notice too many than "Running normally" over a real problem.
function kindOf(a: Raw, start: number, now: number): AlertKind {
  const text = `${a.Impact ?? ""} ${a.Headline ?? ""}`;
  if (/elevator|escalator/i.test(text)) return "elevator";
  return a.MajorAlert === "1" || TROUBLE.test(text) || now - start < DAY ? "trouble" : "notice";
}

export async function loadAlerts(): Promise<{ at: number; alerts: Alert[] }> {
  const res = await fetch(URL_, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`CTA alerts answered ${res.status}`);
  const body = (await res.json()).CTAAlerts, now = Date.now();
  // Codes 25 and 50 mean "no active alerts", which is good news rather than a failure.
  if (!body || !["0", "25", "50"].includes(body.ErrorCode)) throw new Error(`CTA alerts error ${body?.ErrorCode}: ${body?.ErrorMessage}`);
  const alerts: Alert[] = [];
  for (const a of list<Raw>(body.Alert)) {
    const start = when(a.EventStart, "00:00:00"), end = when(a.EventEnd, "23:59:59"), title = plain(a.Headline);
    if (!title || !/^\d+$/.test(a.AlertId) || start > now || end < now) continue;
    const services = list(a.ImpactedService?.Service);
    // Type X covers the whole system: "All Routes", "All Train Routes" or "All Bus Routes".
    const everywhere = services.some((s) => s.ServiceType === "X" && !/bus/i.test(s.ServiceName ?? ""));
    alerts.push({
      id: a.AlertId, title, text: plain(a.ShortDescription), kind: kindOf(a, start, now), since: Number.isNaN(start) ? null : start,
      lines: LINE_IDS.filter((l) => everywhere || services.some((s) => s.ServiceType === "R" && s.ServiceId.toLowerCase() === l.toLowerCase())),
      stations: services.filter((s) => s.ServiceType === "T").map((s) => s.ServiceId),
    });
  }
  const order = { trouble: 0, notice: 1, elevator: 2 };
  return { at: now, alerts: alerts.sort((a, b) => order[a.kind] - order[b.kind] || (b.since ?? 0) - (a.since ?? 0)) };
}
