// Autopilot settings, run history and "run now".
import { z } from "zod";
import {
  autopilotBlocker, DEFAULT_AUTOPILOT, isAutopilotRunning, patchAutopilot, recordBaseline, startAutopilot,
} from "@/lib/autopilot";
import { jsonError, notFound } from "@/lib/http";
import { getAutopilotRuns, getProject } from "@/lib/store";

async function state(id: string) {
  const project = await getProject(id);
  if (!project) return null;
  return {
    settings: { ...DEFAULT_AUTOPILOT, ...project.autopilot },
    running: isAutopilotRunning(id),
    blocker: autopilotBlocker(project),
    runs: await getAutopilotRuns(id),
  };
}

export async function GET(_req: Request, ctx: RouteContext<"/api/projects/[id]/autopilot">) {
  const { id } = await ctx.params;
  const s = await state(id);
  return s ? Response.json(s) : notFound("Project not found");
}

const PatchSchema = z.object({
  enabled: z.boolean().optional(),
  namedOnly: z.boolean().optional(),
  openPr: z.boolean().optional(),
  postComments: z.boolean().optional(),
  intervalSec: z.number().int().min(30).max(3600).optional(),
});

export async function PATCH(req: Request, ctx: RouteContext<"/api/projects/[id]/autopilot">) {
  try {
    const { id } = await ctx.params;
    const body = PatchSchema.parse(await req.json());
    const project = await getProject(id);
    if (!project) return notFound("Project not found");
    if (body.enabled) {
      const blocker = autopilotBlocker(project);
      if (blocker) throw new Error(blocker);
    }
    const updated = await patchAutopilot(id, body);
    // Turning it on (or changing which versions count) starts from the current version.
    // A failure here (e.g. a token without the versions scope) is shown in the dialog;
    // webhooks still work without it.
    if (body.enabled || (body.namedOnly !== undefined && updated.autopilot?.enabled)) {
      await recordBaseline(updated).catch((e) => patchAutopilot(id, { lastError: (e as Error).message }));
    }
    return Response.json(await state(id));
  } catch (e) {
    return jsonError(e, 400);
  }
}

/** Runs the whole pipeline now, without waiting for a new Figma version. */
export async function POST(_req: Request, ctx: RouteContext<"/api/projects/[id]/autopilot">) {
  try {
    const { id } = await ctx.params;
    const project = await getProject(id);
    if (!project) return notFound("Project not found");
    const blocker = autopilotBlocker(project);
    if (blocker) throw new Error(blocker);
    const run = await startAutopilot(id, "manual");
    return Response.json(run, { status: 202 });
  } catch (e) {
    return jsonError(e, 409);
  }
}
