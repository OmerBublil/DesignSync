import { notFound } from "@/lib/http";
import { getScan } from "@/lib/store";

export async function GET(_req: Request, ctx: RouteContext<"/api/scans/[id]">) {
  const { id } = await ctx.params;
  const scan = await getScan(id);
  return scan ? Response.json(scan) : notFound("Scan not found");
}
