import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import type { Gap, Project, Scan } from "@/lib/types";

process.env.DESIGNSYNC_DATA_DIR = mkdtempSync(path.join(tmpdir(), "ds-comments-"));

const posts = vi.hoisted(() => [] as { path: string; body: Record<string, unknown> }[]);
vi.mock("@/lib/figma", () => ({
  figmaFetch: vi.fn(async (p: string, init: { body: Record<string, unknown> }) => {
    posts.push({ path: p, body: init.body });
    return { id: `c${posts.length}` };
  }),
}));

const { commentGroups, formatComment, gapSignature, syncFigmaComments } = await import("@/lib/figma-comments");
const { describeSync } = await import("@/lib/comment-summary");
const store = await import("@/lib/store");

const gap = (id: string, nodeId: string, over: Partial<Gap> = {}): Gap => ({
  id, category: "typography", property: "font-size", expected: "32px", actual: "28px", severity: "medium",
  designNodeId: nodeId, label: `Layer ${nodeId}`, suggestions: [], source: "engine", status: "open", ...over,
});

const designNodes = [
  { id: "0:1", name: "Desktop", type: "FRAME", box: { x: 0, y: 0, width: 1440, height: 3000 }, style: {}, depth: 0, meaningful: false },
  { id: "1:1", name: "Title", type: "TEXT", box: { x: 120, y: 200, width: 600, height: 60 }, style: {}, depth: 1, meaningful: true },
  { id: "1:2", name: "Button", type: "FRAME", box: { x: 120, y: 400, width: 160, height: 48 }, style: {}, depth: 1, meaningful: true },
] as Scan["designNodes"];

async function setup() {
  const now = new Date().toISOString();
  const project = await store.saveProject({
    id: store.newId(), name: "T", siteUrl: "https://example.com", viewport: { width: 1440, height: 900 }, designSource: "figma",
    figma: { fileKey: "FILE", nodeId: "0:1", url: "" }, changes: [], pullRequests: [], createdAt: now, updatedAt: now,
  } satisfies Project);
  const scan = (gaps: Gap[], score = 80) =>
    ({ id: store.newId(), projectId: project.id, breakpointId: "desktop", score, gaps, designNodes }) as unknown as Scan;
  return { project, scan };
}

describe("figma comments", () => {
  it("groups open gaps by layer, worst first", () => {
    const groups = commentGroups({
      designNodes,
      gaps: [
        gap("a", "1:1"), gap("b", "1:2", { severity: "high", property: "color", expected: "#111", actual: "#333" }),
        gap("c", "1:1", { property: "line-height" }), gap("d", "1:1", { status: "fixed" }), gap("e", "", { designNodeId: undefined }),
      ],
    });
    expect(groups.map((g) => [g.nodeId, g.gaps.length])).toEqual([["1:2", 1], ["1:1", 2]]);
    expect(groups[0].box).toEqual(designNodes[2].box);
    const text = formatComment(groups[1], "Desktop", 82);
    expect(text).toContain("“Layer 1:1” differs from the live site");
    expect(text).toContain("• font-size: design 32px · live 28px");
    expect(gapSignature(groups[1].gaps)).toBe(gapSignature([...groups[1].gaps].reverse()));
  });

  it("posts pinned threads once, replies on change and when fixed", async () => {
    const { project, scan } = await setup();
    posts.length = 0;

    const first = await syncFigmaComments(scan([gap("a", "1:1"), gap("b", "1:2")]));
    expect(first).toEqual({ posted: 2, updated: 0, resolved: 0, unchanged: 0 });
    expect(posts[0].path).toBe("/files/FILE/comments");
    // Pinned to the frame, at the layer's position inside it.
    expect(posts.map((p) => p.body.client_meta)).toContainEqual({ node_id: "0:1", node_offset: { x: 124, y: 204 } });

    // Same gaps: nothing posted.
    expect(await syncFigmaComments(scan([gap("a2", "1:1"), gap("b2", "1:2")]))).toMatchObject({ posted: 0, unchanged: 2 });
    expect(posts).toHaveLength(2);

    // Title changed, button fixed.
    const third = await syncFigmaComments(scan([gap("a3", "1:1", { actual: "30px" })], 93));
    expect(third).toEqual({ posted: 0, updated: 1, resolved: 1, unchanged: 0 });
    const threads = (await store.getProject(project.id))!.figmaComments!;
    const reply = posts.find((p) => p.body.comment_id === threads["desktop:1:2"].commentId);
    expect(reply?.body.message).toContain("✅ Fixed");
    expect(threads["desktop:1:2"].resolved).toBe(true);

    // A resolved layer that drifts again gets a fresh thread.
    expect(await syncFigmaComments(scan([gap("a3", "1:1", { actual: "30px" }), gap("b4", "1:2")]))).toMatchObject({ posted: 1, unchanged: 1 });
    expect(describeSync({ posted: 1, updated: 0, resolved: 2, unchanged: 3 })).toBe("1 new, 2 marked fixed");
  });
});
