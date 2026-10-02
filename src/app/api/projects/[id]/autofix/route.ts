// Streams the "Fix everything" run as NDJSON progress events.
import { autofix } from "@/lib/autofix";

export const maxDuration = 600;

export async function POST(req: Request, ctx: RouteContext<"/api/projects/[id]/autofix">) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { breakpointId?: string };
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (o: unknown) => controller.enqueue(encoder.encode(JSON.stringify(o) + "\n"));
      try {
        await autofix(id, body.breakpointId, emit);
      } catch (e) {
        emit({ type: "error", error: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
