import { z } from "zod";
import { jsonError } from "@/lib/http";
import { updateProject } from "@/lib/store";

const ChangeSchema = z.object({
  id: z.string(),
  selector: z.string().min(1),
  property: z.string().min(1),
  value: z.string(),
  previous: z.string().optional(),
  source: z.enum(["visual", "ai", "gap", "manual"]),
  gapId: z.string().optional(),
  media: z.string().optional(),
  createdAt: z.string(),
});

/** Replaces the whole change set (the client owns undo/redo). */
export async function PUT(req: Request, ctx: RouteContext<"/api/projects/[id]/changes">) {
  try {
    const { id } = await ctx.params;
    const changes = z.array(ChangeSchema).parse(await req.json());
    const p = await updateProject(id, (p) => {
      p.changes = changes;
    });
    return Response.json(p.changes);
  } catch (e) {
    return jsonError(e, 400);
  }
}
