import { changesToCss } from "@/lib/diff";
import { notFound } from "@/lib/http";
import { getProject } from "@/lib/store";

/** Downloads the change set as a CSS override stylesheet. */
export async function GET(_req: Request, ctx: RouteContext<"/api/projects/[id]/export">) {
  const { id } = await ctx.params;
  const p = await getProject(id);
  if (!p) return notFound();
  const header = `/* DesignSync overrides for ${p.siteUrl}\n * ${p.changes.length} change(s) — generated ${new Date().toISOString()}\n */\n\n`;
  return new Response(header + changesToCss(p.changes), {
    headers: {
      "content-type": "text/css; charset=utf-8",
      "content-disposition": `attachment; filename="designsync-${p.id}.css"`,
    },
  });
}
