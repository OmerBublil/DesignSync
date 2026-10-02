import { assetName, findBreakpoint } from "@/lib/breakpoints";
import { jsonError, notFound } from "@/lib/http";
import { runScan } from "@/lib/scan";
import { getProject, saveAsset } from "@/lib/store";

export const maxDuration = 300;

/**
 * multipart/form-data:
 *   breakpointId?: string, designImage?: File, figmaJson?: File,
 *   withChanges?: "true", refreshDesign?: "true"
 */
export async function POST(req: Request, ctx: RouteContext<"/api/projects/[id]/scan">) {
  try {
    const { id } = await ctx.params;
    const project = await getProject(id);
    if (!project) return notFound("Project not found");

    let withChanges = false, refreshDesign = false, breakpointId: string | undefined;
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await req.formData();
      breakpointId = (form.get("breakpointId") as string) || undefined;
      const bp = findBreakpoint(project, breakpointId);
      const img = form.get("designImage");
      const json = form.get("figmaJson");
      // Uploaded assets persist per project + breakpoint, so re-scans don't need a re-upload.
      if (img instanceof File && img.size) await saveAsset(id, assetName(bp.id, "design.png"), Buffer.from(await img.arrayBuffer()));
      if (json instanceof File && json.size) await saveAsset(id, assetName(bp.id, "figma.json"), Buffer.from(await json.arrayBuffer()));
      withChanges = form.get("withChanges") === "true";
      refreshDesign = form.get("refreshDesign") === "true";
    }
    const scan = await runScan({ project, breakpointId, withChanges, refreshDesign });
    return Response.json(scan);
  } catch (e) {
    return jsonError(e);
  }
}
