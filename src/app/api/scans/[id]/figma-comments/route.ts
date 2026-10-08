// Posts a scan's open gaps as comments on the Figma layers (see lib/figma-comments.ts).
import { syncFigmaComments } from "@/lib/figma-comments";
import { jsonError, notFound } from "@/lib/http";
import { getScan } from "@/lib/store";

export async function POST(_req: Request, ctx: RouteContext<"/api/scans/[id]/figma-comments">) {
  try {
    const { id } = await ctx.params;
    const scan = await getScan(id);
    if (!scan) return notFound("Scan not found");
    return Response.json(await syncFigmaComments(scan));
  } catch (e) {
    return jsonError(e, 400);
  }
}
