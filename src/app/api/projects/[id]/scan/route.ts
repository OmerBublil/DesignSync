import { jsonError, notFound } from "@/lib/http";
import { runScan } from "@/lib/scan";
import { getProject, readAsset, saveAsset } from "@/lib/store";

export const maxDuration = 300;

/** multipart/form-data: designImage?: File, figmaJson?: File, withChanges?: "true" */
export async function POST(req: Request, ctx: RouteContext<"/api/projects/[id]/scan">) {
  try {
    const { id } = await ctx.params;
    const project = await getProject(id);
    if (!project) return notFound("Project not found");

    let withChanges = false;
    let refreshDesign = false;
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await req.formData();
      const img = form.get("designImage");
      const json = form.get("figmaJson");
      if (img instanceof File && img.size) await saveAsset(id, "design.png", Buffer.from(await img.arrayBuffer()));
      if (json instanceof File && json.size) await saveAsset(id, "figma.json", Buffer.from(await json.arrayBuffer()));
      withChanges = form.get("withChanges") === "true";
      refreshDesign = form.get("refreshDesign") === "true";
    }
    // Uploaded assets persist per project, so re-scans don't need a re-upload.
    const designImage = (await readAsset(id, "design.png")) ?? undefined;
    const jsonBuf = await readAsset(id, "figma.json");
    const scan = await runScan({
      project,
      designImage,
      figmaJson: jsonBuf ? JSON.parse(jsonBuf.toString("utf8")) : undefined,
      withChanges,
      refreshDesign,
    });
    return Response.json(scan);
  } catch (e) {
    return jsonError(e);
  }
}
