import { z } from "zod";
import { parseFigmaUrl } from "@/lib/figma";
import { jsonError } from "@/lib/http";
import { parseRepo } from "@/lib/repo";
import { listProjects, newId, saveProject } from "@/lib/store";
import type { Project } from "@/lib/types";

export async function GET() {
  return Response.json(await listProjects());
}

const CreateSchema = z.object({
  name: z.string().min(1).max(80),
  siteUrl: z.url(),
  designSource: z.enum(["figma", "image", "figma-json"]),
  figmaUrl: z.string().optional(),
  repo: z.string().optional(), // "owner/repo"
  baseBranch: z.string().optional(),
  viewportHeight: z.number().optional(),
});

export async function POST(req: Request) {
  try {
    const body = CreateSchema.parse(await req.json());
    let figma: Project["figma"];
    if (body.designSource === "figma") {
      figma = parseFigmaUrl(body.figmaUrl ?? "") ?? undefined;
      if (!figma) throw new Error("Invalid Figma link. Use Share → Copy link to selection on a frame.");
    }
    const now = new Date().toISOString();
    const project: Project = {
      id: newId(10),
      name: body.name,
      siteUrl: body.siteUrl,
      viewport: { width: 1440, height: body.viewportHeight ?? 900 },
      designSource: body.designSource,
      figma,
      repo: parseRepo(body.repo, body.baseBranch),
      changes: [],
      pullRequests: [],
      createdAt: now,
      updatedAt: now,
    };
    await saveProject(project);
    return Response.json(project, { status: 201 });
  } catch (e) {
    return jsonError(e, 400);
  }
}
