"use client";
import { Analytics } from "@vercel/analytics/next";
import { visitUrl } from "@/lib/visit";

const clean = <T extends { url: string }>(event: T) => ({ ...event, url: visitUrl(event.url) });

/** Counts visits with Vercel Web Analytics: no cookies, and only the address `visitUrl` allows. */
export function Visits() { return <Analytics beforeSend={clean} />; }
