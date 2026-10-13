// Figma webhooks v2 receiver. Register a FILE_VERSION_UPDATE webhook that points
// here (see README) and every named version starts an autopilot run for the
// projects linked to that file.
import { timingSafeEqual } from "crypto";
import { checkForDesignUpdate } from "@/lib/autopilot";
import { toVersion } from "@/lib/figma";
import { listProjects } from "@/lib/store";

interface FigmaWebhookEvent {
  event_type: string;
  passcode?: string;
  file_key?: string;
  version_id?: string;
  label?: string;
  description?: string;
  triggered_by?: { handle?: string };
  timestamp?: string;
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(req: Request) {
  const secret = process.env.FIGMA_WEBHOOK_PASSCODE || "";
  if (!secret) return Response.json({ error: "Set FIGMA_WEBHOOK_PASSCODE to accept Figma webhooks." }, { status: 503 });
  const event = (await req.json().catch(() => null)) as FigmaWebhookEvent | null;
  if (!event || !same(event.passcode ?? "", secret)) return Response.json({ error: "Invalid passcode" }, { status: 401 });
  if (event.event_type === "PING") return Response.json({ ok: true });
  if (event.event_type !== "FILE_VERSION_UPDATE" || !event.file_key || !event.version_id) return Response.json({ ignored: true });

  const version = toVersion({
    id: event.version_id, created_at: event.timestamp ?? new Date().toISOString(),
    label: event.label, description: event.description, user: event.triggered_by,
  });
  const projects = (await listProjects()).filter((p) => p.autopilot?.enabled && p.figma?.fileKey === event.file_key);
  // Figma wants a quick 200; the runs continue in the background.
  const started = await Promise.all(projects.map((p) => checkForDesignUpdate(p.id, "webhook", version).catch(() => null)));
  return Response.json({ ok: true, runs: started.filter(Boolean).map((r) => r!.id) });
}
