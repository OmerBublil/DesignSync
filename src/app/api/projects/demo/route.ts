// Creates a ready-to-scan demo project: the bundled "Lumen" landing page
// (with deliberate design drift) against its offline Figma export, at three
// responsive breakpoints.
import { promises as fs } from "fs";
import path from "path";
import { PRESET_BREAKPOINTS, assetName } from "@/lib/breakpoints";
import { jsonError } from "@/lib/http";
import { newId, saveAsset, saveProject } from "@/lib/store";
import type { Project } from "@/lib/types";

export async function POST(req: Request) {
  try {
    const origin = new URL(req.url).origin;
    const dir = path.join(process.cwd(), "public/demo/design");
    const now = new Date().toISOString();
    const project: Project = {
      id: newId(10),
      name: "Lumen landing (demo)",
      siteUrl: `${origin}/demo/index.html`,
      viewport: { width: 1440, height: 900 },
      designSource: "figma-json",
      breakpoints: PRESET_BREAKPOINTS,
      changes: [],
      pullRequests: [],
      createdAt: now,
      updatedAt: now,
    };
    for (const bp of PRESET_BREAKPOINTS) {
      await saveAsset(project.id, assetName(bp.id, "design.png"), await fs.readFile(path.join(dir, `lumen-${bp.id}.png`)));
      await saveAsset(project.id, assetName(bp.id, "figma.json"), await fs.readFile(path.join(dir, `lumen-${bp.id}.figma.json`)));
    }
    await saveProject(project);
    return Response.json(project, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
