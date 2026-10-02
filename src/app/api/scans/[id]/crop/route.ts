// GET /api/scans/:id/crop?gap=<gapId>&which=design|live → PNG thumbnail of the gap area.
import { gapBoxes } from "@/lib/gapbox";
import { notFound } from "@/lib/http";
import { cropRegion } from "@/lib/pixel";
import { getScan, readScanFile } from "@/lib/store";

export async function GET(req: Request, ctx: RouteContext<"/api/scans/[id]/crop">) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const which = url.searchParams.get("which") === "live" ? "live" : "design";
  const scan = await getScan(id);
  const gap = scan?.gaps.find((g) => g.id === url.searchParams.get("gap"));
  if (!scan || !gap) return notFound();
  const box = gapBoxes(scan, gap)[which] ?? gapBoxes(scan, gap)[which === "live" ? "design" : "live"];
  if (!box) return notFound("No location for this gap");
  const img = await readScanFile(id, which === "live" ? "site.png" : "design.png");
  if (!img) return notFound();
  return new Response(new Uint8Array(cropRegion(img, box)), {
    headers: { "content-type": "image/png", "cache-control": "private, max-age=31536000, immutable" },
  });
}
