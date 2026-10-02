// Opens a GitHub pull request for the project's change set.
// Streams progress lines (NDJSON) so the UI can show what the agent is doing.
import { createDesignFixPr } from "@/lib/github";
import { notFound } from "@/lib/http";
import { getProject, getScan, updateProject } from "@/lib/store";

export const maxDuration = 600;

export async function POST(_req: Request, ctx: RouteContext<"/api/projects/[id]/pr">) {
  const { id } = await ctx.params;
  const project = await getProject(id);
  if (!project) return notFound();
  const scan = project.lastScanId ? await getScan(project.lastScanId) : null;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (o: unknown) => controller.enqueue(encoder.encode(JSON.stringify(o) + "\n"));
      try {
        const pr = await createDesignFixPr(project, scan, (msg) => emit({ type: "progress", message: msg }));
        await updateProject(id, (p) => {
          p.pullRequests.unshift({ url: pr.url, number: pr.number, createdAt: new Date().toISOString() });
        });
        emit({ type: "done", pr });
      } catch (e) {
        emit({ type: "error", error: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
