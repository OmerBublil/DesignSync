import { z } from "zod";
import { jsonError, notFound } from "@/lib/http";
import { refreshScanSummary } from "@/lib/scan";
import { getScan, saveScan } from "@/lib/store";

const Body = z.object({ gapIds: z.array(z.string()), status: z.enum(["open", "fixed", "ignored"]) });

export async function PATCH(req: Request, ctx: RouteContext<"/api/scans/[id]/gaps">) {
  try {
    const { id } = await ctx.params;
    const { gapIds, status } = Body.parse(await req.json());
    const scan = await getScan(id);
    if (!scan) return notFound();
    for (const g of scan.gaps) if (gapIds.includes(g.id)) g.status = status;
    await refreshScanSummary(scan);
    await saveScan(scan);
    return Response.json(scan.gaps);
  } catch (e) {
    return jsonError(e, 400);
  }
}
