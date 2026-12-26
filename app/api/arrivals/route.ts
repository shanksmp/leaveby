import { network } from "@/lib/server/network";
import { only } from "@/lib/server/query";
import { getArrivals } from "@/lib/server/source";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const id = only(request.url, "station") ?? "";
  if (!network().byId.has(id)) return Response.json({ error: "Unknown station." }, { status: 400 });
  try {
    return Response.json(await getArrivals(id), { headers: { "Cache-Control": "public, max-age=0, s-maxage=10" } });
  } catch {
    return Response.json({ error: "Arrival times are not available right now." }, { status: 503 });
  }
}
