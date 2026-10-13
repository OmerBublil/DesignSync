// Browser-side API client.
import type { AutofixEvent } from "./autofix-types";
import type { AutopilotRun, AutopilotSettings, Change, CommentSyncResult, ChatMessage, Gap, Project, Scan } from "./types";
export type { AutofixEvent };

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export interface Health { anthropic: boolean; figma: boolean; github: boolean; model: string }

export interface AutopilotState { settings: AutopilotSettings; running: boolean; blocker: string | null; runs: AutopilotRun[] }

export const api = {
  health: () => req<Health>("/api/health"),
  projects: () => req<Project[]>("/api/projects"),
  project: (id: string) => req<Project>(`/api/projects/${id}`),
  createProject: (body: Record<string, unknown>) => req<Project>("/api/projects", json(body)),
  createDemo: () => req<Project>("/api/projects/demo", { method: "POST" }),
  updateProject: (id: string, body: Record<string, unknown>) => req<Project>(`/api/projects/${id}`, json(body, "PATCH")),
  deleteProject: (id: string) => req<void>(`/api/projects/${id}`, { method: "DELETE" }),
  scan: (id: string, form?: FormData) => req<Scan>(`/api/projects/${id}/scan`, { method: "POST", body: form }),
  getScan: (id: string) => req<Scan>(`/api/scans/${id}`),
  review: (scanId: string) => req<Scan>(`/api/scans/${scanId}/review`, { method: "POST" }),
  setGapStatus: (scanId: string, gapIds: string[], status: Gap["status"]) =>
    req<Gap[]>(`/api/scans/${scanId}/gaps`, json({ gapIds, status }, "PATCH")),
  saveChanges: (id: string, changes: Change[]) => req<Change[]>(`/api/projects/${id}/changes`, json(changes, "PUT")),
  chatHistory: (id: string) => req<ChatMessage[]>(`/api/projects/${id}/chat`),
  clearChat: (id: string) => req<void>(`/api/projects/${id}/chat`, { method: "DELETE" }),
  chat: (id: string, message: string, selectedSelector?: string, scanId?: string) =>
    req<{ message: ChatMessage; changes: Change[]; gapUpdates: { gapId: string; status: Gap["status"] }[] }>(
      `/api/projects/${id}/chat`,
      json({ message, selectedSelector, scanId })
    ),
  autopilot: (id: string) => req<AutopilotState>(`/api/projects/${id}/autopilot`),
  setAutopilot: (id: string, body: Partial<Pick<AutopilotSettings, "enabled" | "namedOnly" | "openPr" | "postComments" | "intervalSec">>) =>
    req<AutopilotState>(`/api/projects/${id}/autopilot`, json(body, "PATCH")),
  runAutopilot: (id: string) => req<AutopilotRun>(`/api/projects/${id}/autopilot`, { method: "POST" }),
  postFigmaComments: (scanId: string) => req<CommentSyncResult>(`/api/scans/${scanId}/figma-comments`, { method: "POST" }),
  /** Streams NDJSON progress events while the PR agent works. */
  openPr(id: string, onEvent: (e: { type: string; message?: string; error?: string; pr?: { url: string; number: number; files: string[] } }) => void) {
    return streamNdjson(`/api/projects/${id}/pr`, {}, onEvent);
  },
  /** Streams the "Fix everything" run. */
  autofix(id: string, breakpointId: string, onEvent: (e: AutofixEvent) => void) {
    return streamNdjson(`/api/projects/${id}/autofix`, { breakpointId }, onEvent);
  },
};

async function streamNdjson<T>(url: string, body: unknown, onEvent: (e: T) => void) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.body) throw new Error("No response");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const l of lines) if (l.trim()) onEvent(JSON.parse(l));
  }
}

export const cropUrl = (scanId: string, gapId: string, which: "design" | "live") =>
  `/api/scans/${scanId}/crop?gap=${encodeURIComponent(gapId)}&which=${which}`;
export const reportUrl = (scanId: string) => `/api/scans/${scanId}/report`;

export const scanImage = (scanId: string, name: "design.png" | "site.png" | "site-aligned.png" | "diff.png") => `/api/scans/${scanId}/files/${name}`;
