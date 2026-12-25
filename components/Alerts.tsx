"use client";
import type { Alert, AlertList } from "@/lib/types";
import { Icon, LineDots } from "./bits";

/** One-line version for the commute sign and station boards. Opens the full list. */
export function AlertRow({ alert, lead, onOpen }: { alert: Alert; lead?: string; onOpen(): void }) {
  return <button className={`alert-row ${lead ? "around" : alert.kind}`} onClick={onOpen} title="Read the full alert"><span>{lead}{alert.title}</span><small>Details</small></button>;
}

const PARTS = [["trouble", "May affect your ride"], ["notice", "Good to know"], ["elevator", "Elevators and escalators"]] as const;

export function AlertsPanel({ data, failed, live, onClose }: { data: AlertList | null; failed: boolean; live: boolean; onClose(): void }) {
  return (
    <section className="panel alerts" aria-label="CTA service alerts">
      <div className="panel-head"><h2>CTA service alerts</h2><button className="round" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
      {!live ? <p className="empty">Alerts are only shown with live trains.</p>
        : failed || !data ? <p className="empty">{failed ? "CTA's alerts can't be reached right now. Trying again shortly." : "Loading alerts…"}</p>
        : !data.alerts.length ? <p className="empty">No alerts for any &apos;L&apos; line right now.</p>
        : PARTS.map(([kind, title]) => {
          const some = data.alerts.filter((a) => a.kind === kind);
          return some.length > 0 && (
            <div key={kind} className={kind}>
              <h3>{title}</h3>
              <ul>{some.map((a) => (
                <li key={a.id}>
                  <p><b>{a.title}</b> <LineDots lines={a.lines} /></p>
                  {a.text && <p>{a.text}</p>}
                  <a href={`https://www.transitchicago.com/travel-information/alert-detail/?AlertId=${a.id}`} target="_blank" rel="noreferrer">Read more on CTA&apos;s site</a>
                </li>
              ))}</ul>
            </div>
          );
        })}
    </section>
  );
}
