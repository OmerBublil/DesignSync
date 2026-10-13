// Posts the gaps a scan still has as comments pinned on the Figma design, so
// designers see them where they work. One thread per layer: a changed set of
// gaps gets a reply, and a layer that matches again gets a "fixed" reply.
// Threads are remembered on the project, so re-posting never duplicates them.
import { findBreakpoint } from "./breakpoints";
import { figmaFetch } from "./figma";
import { getProject, updateProject } from "./store";
import type { CommentSyncResult, FigmaCommentThread, Gap, Scan } from "./types";

const RANK = { high: 0, medium: 1, low: 2 } as const;
const MAX_LINES = 6;

export interface CommentGroup { nodeId: string; label: string; gaps: Gap[]; box?: { x: number; y: number } }

/** Open gaps grouped by design layer, worst first. */
export function commentGroups(scan: Pick<Scan, "gaps" | "designNodes">): CommentGroup[] {
  const groups = new Map<string, CommentGroup>();
  for (const g of scan.gaps) {
    if (g.status !== "open" || !g.designNodeId) continue;
    let group = groups.get(g.designNodeId);
    if (!group) {
      const node = scan.designNodes.find((n) => n.id === g.designNodeId);
      group = { nodeId: g.designNodeId, label: g.label || g.designNodeName || node?.name || "Layer", gaps: [], box: node?.box };
      groups.set(g.designNodeId, group);
    }
    group.gaps.push(g);
  }
  const worst = (c: CommentGroup) => Math.min(...c.gaps.map((g) => RANK[g.severity]));
  return [...groups.values()].sort((a, b) => worst(a) - worst(b) || b.gaps.length - a.gaps.length);
}

export const gapSignature = (gaps: Gap[]) =>
  gaps.map((g) => `${g.property}:${g.expected}>${g.actual}`).sort().join("|");

const gapLine = (g: Gap) =>
  g.category === "missing" ? `• Missing on the live site` : `• ${g.property}: design ${g.expected} · live ${g.actual}`;

export function formatComment(group: CommentGroup, breakpointName: string, score: number, update = false) {
  const lines = group.gaps.slice(0, MAX_LINES).map(gapLine);
  if (group.gaps.length > MAX_LINES) lines.push(`• …and ${group.gaps.length - MAX_LINES} more`);
  const head = update
    ? `Update · ${breakpointName}: “${group.label}” still differs from the live site:`
    : `DesignSync · ${breakpointName}: “${group.label}” differs from the live site:`;
  return `${head}\n${lines.join("\n")}\nScore ${score}/100. I'll reply here when it matches.`;
}

// One sync per project at a time, so two clicks can't post the same thread twice.
const g = globalThis as unknown as { __dsCommentSync?: Set<string> };
const syncing = (g.__dsCommentSync ??= new Set<string>());

/**
 * Brings the Figma comments in line with a scan: new threads for layers with
 * gaps (at most `max`), replies where the gaps changed, "fixed" replies where
 * a layer no longer has any.
 */
export async function syncFigmaComments(scan: Scan, opts: { max?: number } = {}): Promise<CommentSyncResult> {
  const project = await getProject(scan.projectId);
  if (!project) throw new Error("Project not found");
  if (!project.figma) throw new Error("Comments need a project linked to a Figma file.");
  if (syncing.has(project.id)) throw new Error("Already posting comments for this project.");
  syncing.add(project.id);
  try {
    const { fileKey } = project.figma;
    const bp = findBreakpoint(project, scan.breakpointId);
    // Comments are pinned to the breakpoint's frame at the layer's position in it.
    const frameId = scan.designNodes.find((n) => n.depth === 0)?.id;
    const threads: Record<string, FigmaCommentThread> = { ...project.figmaComments };
    const result: CommentSyncResult = { posted: 0, updated: 0, resolved: 0, unchanged: 0 };
    const post = (body: Record<string, unknown>) =>
      figmaFetch<{ id: string }>(`/files/${fileKey}/comments`, { method: "POST", body });

    const groups = commentGroups(scan);
    const current = new Set(groups.map((c) => `${bp.id}:${c.nodeId}`));
    try {
      for (const group of groups.slice(0, opts.max ?? 15)) {
        const key = `${bp.id}:${group.nodeId}`;
        const signature = gapSignature(group.gaps);
        const open = threads[key] && !threads[key].resolved ? threads[key] : undefined;
        if (open?.signature === signature) {
          result.unchanged++;
        } else if (open) {
          await post({ message: formatComment(group, bp.name, scan.score, true), comment_id: open.commentId });
          threads[key] = { ...open, signature };
          result.updated++;
        } else {
          const at = group.box ? { x: Math.round(group.box.x + 4), y: Math.round(group.box.y + 4) } : { x: 0, y: 0 };
          const pin = frameId ? { client_meta: { node_id: frameId, node_offset: at } } : {};
          const c = await post({ message: formatComment(group, bp.name, scan.score), ...pin });
          threads[key] = { commentId: c.id, breakpointId: bp.id, nodeId: group.nodeId, signature, postedAt: new Date().toISOString() };
          result.posted++;
        }
      }
      for (const [key, t] of Object.entries(threads)) {
        if (t.resolved || t.breakpointId !== bp.id || current.has(key)) continue;
        await post({ message: `✅ Fixed — this layer matches the live site now (${bp.name}, score ${scan.score}/100).`, comment_id: t.commentId });
        threads[key] = { ...t, resolved: true };
        result.resolved++;
      }
    } finally {
      // Keep what was posted even if a later call failed.
      await updateProject(project.id, (p) => {
        p.figmaComments = threads;
      });
    }
    return result;
  } finally {
    syncing.delete(project.id);
  }
}

