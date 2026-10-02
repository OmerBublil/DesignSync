import { notFound } from "@/lib/http";
import { readScanFile } from "@/lib/store";

export async function GET(_req: Request, ctx: RouteContext<"/api/scans/[id]/files/[name]">) {
  const { id, name } = await ctx.params;
  const buf = await readScanFile(id, name);
  if (!buf) return notFound();
  return new Response(new Uint8Array(buf), {
    headers: { "content-type": "image/png", "cache-control": "private, max-age=31536000, immutable" },
  });
}
