import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/types";

process.env.DESIGNSYNC_DATA_DIR = mkdtempSync(path.join(tmpdir(), "ds-autopilot-"));
process.env.FIGMA_TOKEN = "test";
process.env.GITHUB_TOKEN = "test";
process.env.ANTHROPIC_API_KEY = "test";

const figma = vi.hoisted(() => ({ latest: { id: "v1", label: "Initial", createdAt: "2026-10-01T10:00:00Z" } as { id: string; label?: string; user?: string; createdAt: string } | null }));
const calls = vi.hoisted(() => ({ scans: [] as string[], prs: [] as { context?: string }[] }));

vi.mock("@/lib/figma", () => ({ latestFigmaVersion: vi.fn(async () => figma.latest) }));
vi.mock("@/lib/scan", () => ({
  runScan: vi.fn(async ({ breakpointId, refreshDesign }: { breakpointId: string; refreshDesign: boolean }) => {
    expect(refreshDesign).toBe(true);
    calls.scans.push(breakpointId);
  }),
}));
vi.mock("@/lib/autofix", async () => {
  const store = await import("@/lib/store");
  return {
    // Adds one change per breakpoint and reports 60 → 95.
    autofix: vi.fn(async (projectId: string, bpId: string, emit: (e: unknown) => void) => {
      emit({ type: "baseline", score: 60, open: 8, scanId: `s-${bpId}` });
      await store.updateProject(projectId, (p) => {
        p.changes.push({ id: bpId, selector: `.${bpId}`, property: "color", value: "red", source: "gap", createdAt: "" });
      });
      emit({ type: "done", before: { score: 60, open: 8, mismatch: 4 }, after: { score: 95, open: 1, mismatch: 1 }, scan: { id: `s-${bpId}` }, changes: [] });
    }),
  };
});
vi.mock("@/lib/github", () => ({
  createDesignFixPr: vi.fn(async (_p: Project, _s: unknown, _log: unknown, opts: { context?: string }) => {
    calls.prs.push(opts);
    return { url: "https://github.com/o/r/pull/7", number: 7, branch: "b", files: ["a.css"], summary: "" };
  }),
}));

const { checkForDesignUpdate, isAutopilotRunning, patchAutopilot } = await import("@/lib/autopilot");
const store = await import("@/lib/store");

async function makeProject(): Promise<Project> {
  const now = new Date().toISOString();
  return store.saveProject({
    id: store.newId(), name: "Test", siteUrl: "https://example.com", viewport: { width: 1440, height: 900 },
    designSource: "figma", figma: { fileKey: "KEY", nodeId: "1:1", url: "https://figma.com/design/KEY" },
    repo: { owner: "o", repo: "r", baseBranch: "main" },
    breakpoints: [
      { id: "desktop", name: "Desktop", width: 1440 },
      { id: "tablet", name: "Tablet", width: 834 }, // no frame linked: skipped
      { id: "mobile", name: "Mobile", width: 390, figmaNodeId: "2:2" },
    ],
    changes: [], pullRequests: [], createdAt: now, updatedAt: now,
  });
}

const settle = (id: string) => vi.waitFor(() => expect(isAutopilotRunning(id)).toBe(false));

describe("design autopilot", () => {
  beforeEach(() => {
    calls.scans = [];
    calls.prs = [];
    figma.latest = { id: "v1", label: "Initial", createdAt: "2026-10-01T10:00:00Z" };
  });

  it("does nothing while disabled, and only records a baseline on the first check", async () => {
    const p = await makeProject();
    expect(await checkForDesignUpdate(p.id)).toBeNull();
    await patchAutopilot(p.id, { enabled: true });
    expect(await checkForDesignUpdate(p.id)).toBeNull();
    expect((await store.getProject(p.id))!.autopilot!.lastVersionId).toBe("v1");
    expect(await checkForDesignUpdate(p.id)).toBeNull();
    expect(calls.scans).toEqual([]);
  });

  it("treats the first named version as new when the file had none", async () => {
    const p = await makeProject();
    figma.latest = null;
    await patchAutopilot(p.id, { enabled: true });
    expect(await checkForDesignUpdate(p.id)).toBeNull();
    figma.latest = { id: "v5", label: "First named", createdAt: "2026-10-05T00:00:00Z" };
    expect((await checkForDesignUpdate(p.id))?.version?.id).toBe("v5");
    await settle(p.id);
  });

  it("refreshes, fixes and opens a PR when a new version appears", async () => {
    const p = await makeProject();
    await patchAutopilot(p.id, { enabled: true, lastVersionId: "v1" });
    figma.latest = { id: "v2", label: "Button colors", user: "dana", createdAt: "2026-10-02T09:30:00Z" };

    const run = await checkForDesignUpdate(p.id);
    expect(run?.version?.id).toBe("v2");
    await settle(p.id);

    expect(calls.scans).toEqual(["desktop", "mobile"]);
    const [saved] = await store.getAutopilotRuns(p.id);
    expect(saved.status).toBe("done");
    expect(saved.results.map((r) => [r.name, r.before, r.after])).toEqual([["Desktop", 60, 95], ["Mobile", 60, 95]]);
    expect(saved.changesAdded).toBe(2);
    expect(saved.pr).toEqual({ url: "https://github.com/o/r/pull/7", number: 7 });
    expect(saved.log.some((l) => l.message.includes("Tablet: no Figma frame linked"))).toBe(true);
    expect(calls.prs[0].context).toContain("Button colors");
    expect(calls.prs[0].context).toContain("| Mobile | 60 | **95** | 1 |");

    const after = (await store.getProject(p.id))!;
    expect(after.autopilot!.lastVersionId).toBe("v2");
    expect(after.pullRequests[0].number).toBe(7);
    // The same version doesn't trigger again.
    expect(await checkForDesignUpdate(p.id)).toBeNull();
  });

  it("acts on a webhook's version even before a baseline exists, and respects openPr", async () => {
    const p = await makeProject();
    await patchAutopilot(p.id, { enabled: true, openPr: false });
    const run = await checkForDesignUpdate(p.id, "webhook", { id: "v9", label: "Hero", createdAt: "2026-10-03T00:00:00Z" });
    expect(run?.trigger).toBe("webhook");
    await settle(p.id);
    const [saved] = await store.getAutopilotRuns(p.id);
    expect(saved.status).toBe("done");
    expect(saved.pr).toBeUndefined();
    expect(calls.prs).toEqual([]);
  });
});
