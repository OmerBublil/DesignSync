import { z } from "zod";
import { runAgent } from "@/lib/claude";
import { jsonError, notFound } from "@/lib/http";
import { getChat, getProject, getScan, saveChat, saveScan, updateProject, upsertChanges } from "@/lib/store";
import { refreshScanSummary } from "@/lib/scan";
import type { ChatMessage } from "@/lib/types";

export const maxDuration = 300;

export async function GET(_req: Request, ctx: RouteContext<"/api/projects/[id]/chat">) {
  const { id } = await ctx.params;
  return Response.json(await getChat(id));
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/projects/[id]/chat">) {
  const { id } = await ctx.params;
  await saveChat(id, []);
  return new Response(null, { status: 204 });
}

const Body = z.object({
  message: z.string().min(1).max(4000),
  selectedSelector: z.string().optional(),
  scanId: z.string().optional(),
});

export async function POST(req: Request, ctx: RouteContext<"/api/projects/[id]/chat">) {
  try {
    const { id } = await ctx.params;
    const { message, selectedSelector, scanId } = Body.parse(await req.json());
    const project = await getProject(id);
    if (!project) return notFound();
    const sid = scanId ?? project.lastScanId;
    const scan = sid ? await getScan(sid) : null;
    const history = await getChat(id);

    const result = await runAgent(
      { project, scan },
      history.map((m) => ({ role: m.role, content: m.content })),
      message,
      selectedSelector
    );

    const updated = await updateProject(id, (p) => upsertChanges(p, result.changes));
    if (scan && result.gapUpdates.length) {
      for (const u of result.gapUpdates) {
        const g = scan.gaps.find((g) => g.id === u.gapId);
        if (g) g.status = u.status;
      }
      await refreshScanSummary(scan);
      await saveScan(scan);
    }
    const now = new Date().toISOString();
    const userMsg: ChatMessage = { role: "user", content: message, createdAt: now };
    const botMsg: ChatMessage = {
      role: "assistant",
      content: result.reply || "Done.",
      changes: result.changes,
      createdAt: new Date().toISOString(),
    };
    await saveChat(id, [...history, userMsg, botMsg]);
    return Response.json({ message: botMsg, changes: updated.changes, gapUpdates: result.gapUpdates, toolLog: result.toolLog });
  } catch (e) {
    return jsonError(e);
  }
}
