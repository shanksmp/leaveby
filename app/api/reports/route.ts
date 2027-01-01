import { told } from "@/lib/reports";
import { network } from "@/lib/server/network";
import { only } from "@/lib/server/query";
import { gate, reports } from "@/lib/server/reports";
import { getSnapshot } from "@/lib/server/source";

export const dynamic = "force-dynamic";

const no = (error: string, status: number) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
const places = gate(20, 10), riders = gate(4, 0.5), votes = gate(10, 4); // a whole train can share one address, so that one is looser

export async function GET(request: Request) {
  if (only(request.url) === null) return no("Nothing extra can be asked here.", 400);
  const desk = reports(); if (!desk) return no("Rider reports aren't switched on.", 404);
  try { return Response.json(await desk.list(), { headers: { "Cache-Control": "public, max-age=0, s-maxage=10" } }); } catch { return no("Rider reports are not available right now.", 503); }
}

export async function POST(request: Request) {
  const desk = reports(); if (!desk) return no("Rider reports aren't switched on.", 404);
  if (only(request.url) === null || !request.headers.get("content-type")?.startsWith("application/json") || Number(request.headers.get("content-length") ?? 1e9) > 400) return no("That can't be read.", 400);
  const t = told(await request.json().catch(() => null)); if (!t) return no("That can't be read.", 400);
  if (!places(request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown") || !(t.do === "vote" ? votes : riders)(t.rider)) return no("That's a lot of reports. Try again in a few minutes.", 429);
  try {
    // Only trains running now and real stations.
    if (t.do === "report" && !network().byId.has(t.place) && !(await getSnapshot()).trains.some((x) => `${x.line}-${x.run}` === t.place)) return no("That train isn't on the map any more.", 409);
    const list = await desk.tell(t);
    return list ? Response.json(list, { headers: { "Cache-Control": "no-store" } }) : no(t.do === "vote" ? "That report is already over." : "Too many reports right now.", 409);
  } catch { return no("Rider reports are not available right now.", 503); }
}
