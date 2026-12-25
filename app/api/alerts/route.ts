import { getAlerts } from "@/lib/server/source";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await getAlerts(), { headers: { "Cache-Control": "public, max-age=0, s-maxage=30" } });
  } catch {
    return Response.json({ error: "CTA's service alerts are not available right now." }, { status: 503 });
  }
}
