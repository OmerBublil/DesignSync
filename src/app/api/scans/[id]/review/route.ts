import { reviewScan } from "@/lib/claude";
import { jsonError, notFound } from "@/lib/http";
import { refreshScanSummary } from "@/lib/scan";
import { getScan, readScanFile, saveScan } from "@/lib/store";

export const maxDuration = 300;

/** Asks Claude to validate the engine's gaps and add what it missed. */
export async function POST(_req: Request, ctx: RouteContext<"/api/scans/[id]/review">) {
  try {
    const { id } = await ctx.params;
    const scan = await getScan(id);
    if (!scan) return notFound("Scan not found");
    const design = await readScanFile(id, "design.png");
    const site = await readScanFile(id, "site.png");
    if (!design || !site) return notFound("Scan images missing");
    await reviewScan(scan, design, site);
    await refreshScanSummary(scan);
    await saveScan(scan);
    return Response.json(scan);
  } catch (e) {
    return jsonError(e);
  }
}
