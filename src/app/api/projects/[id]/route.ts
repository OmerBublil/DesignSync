import { z } from "zod";
import { parseFigmaUrl } from "@/lib/figma";
import { jsonError, notFound } from "@/lib/http";
import { deleteProject, getProject, updateProject } from "@/lib/store";
import { parseRepo } from "@/lib/repo";

export async function GET(_req: Request, ctx: RouteContext<"/api/projects/[id]">) {
  const { id } = await ctx.params;
  const p = await getProject(id);
  return p ? Response.json(p) : notFound("Project not found");
}

const PatchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  siteUrl: z.url().optional(),
  figmaUrl: z.string().optional(),
  repo: z.string().optional(),
  baseBranch: z.string().optional(),
});

export async function PATCH(req: Request, ctx: RouteContext<"/api/projects/[id]">) {
  try {
    const { id } = await ctx.params;
    const body = PatchSchema.parse(await req.json());
    const p = await updateProject(id, (p) => {
      if (body.name) p.name = body.name;
      if (body.siteUrl) p.siteUrl = body.siteUrl;
      if (body.figmaUrl !== undefined) {
        const ref = parseFigmaUrl(body.figmaUrl);
        if (!ref) throw new Error("Invalid Figma link");
        p.figma = ref;
      }
      if (body.repo !== undefined) p.repo = parseRepo(body.repo, body.baseBranch);
    });
    return Response.json(p);
  } catch (e) {
    return jsonError(e, 400);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/projects/[id]">) {
  const { id } = await ctx.params;
  await deleteProject(id);
  return new Response(null, { status: 204 });
}
