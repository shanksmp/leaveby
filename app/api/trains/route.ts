import { only } from "@/lib/server/query";
import { getSnapshot } from "@/lib/server/source";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (only(request.url) === null) return Response.json({ error: "Nothing extra can be asked here." }, { status: 400 });
  try {
    return Response.json(await getSnapshot(), { headers: { "Cache-Control": "public, max-age=0, s-maxage=10" } });
  } catch {
    return Response.json({ error: "The train feed is not answering right now." }, { status: 503 });
  }
}
