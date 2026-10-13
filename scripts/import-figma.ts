// Bulk import: creates (or refreshes) one DesignSync project per site route
// from a mapping file of Figma frames, so a whole Figma file can be brought in
// at once instead of pasting links one by one.
//
//   npm run figma:import -- figma-import.example.json [--dry-run] [--only=Home,Blog] [--no-fetch]
//
// Mapping file: { fileKey, siteBase, namePrefix?, repo?, baseBranch?,
//   pages: [{ name, path, mobile?, desktop?, tablet?, steps?, mobileSteps?, desktopSteps?, area? }] }
//   — frame values are Figma node ids ("27:1874"); steps are documented in src/lib/steps.ts.
// Frames are fetched in batches (few API calls) and cached as project assets, so
// later scans don't touch the Figma API. Paths containing <placeholders> are skipped.
import { loadEnvConfig } from "@next/env";
import { readFileSync } from "fs";
import { assetName } from "../src/lib/breakpoints";
import { fetchFigmaFrames } from "../src/lib/figma";
import { parseRepo } from "../src/lib/repo";
import { listProjects, newId, saveAsset, saveProject } from "../src/lib/store";
import { CaptureStepsSchema } from "../src/lib/steps";
import type { Breakpoint, CaptureArea, CaptureStep, Project } from "../src/lib/types";

interface PageEntry {
  name: string; path: string; mobile?: string; tablet?: string; desktop?: string; verify?: string;
  /** Interactions before capture (all breakpoints), or per breakpoint below. */
  steps?: CaptureStep[]; mobileSteps?: CaptureStep[]; tabletSteps?: CaptureStep[]; desktopSteps?: CaptureStep[];
  /** "viewport" for popups / overlays: compare one screen instead of the whole page. */
  area?: CaptureArea;
  captureCss?: string;
}
interface Mapping {
  fileKey: string; siteBase: string; namePrefix?: string; repo?: string; baseBranch?: string; pages: PageEntry[];
  /** Compare design only — copy and photos come from a CMS (Project.ignoreContent). */
  ignoreContent?: boolean;
  /** CSS applied while capturing every page (flatten sticky / parallax effects). Pages can add their own. */
  captureCss?: string;
  /** Reusable path fragments: "{search}" in a path is replaced by vars.search (vars may nest). */
  vars?: Record<string, string>;
}

const BP_DEFAULTS: Record<"mobile" | "tablet" | "desktop", { name: string; width: number }> = {
  mobile: { name: "Mobile", width: 375 },
  tablet: { name: "Tablet", width: 834 },
  desktop: { name: "Desktop", width: 1440 },
};

// Same env files as `next dev` (.env.local → FIGMA_TOKEN).
loadEnvConfig(process.cwd());

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
const noFetch = args.includes("--no-fetch");
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",").map((s) => s.trim().toLowerCase());
if (!file) {
  console.error("Usage: npm run figma:import -- <mapping.json> [--dry-run] [--only=Name,Name] [--no-fetch]");
  process.exit(1);
}

const mapping = JSON.parse(readFileSync(file, "utf8")) as Mapping;
const figmaUrl = (nodeId: string) => `https://www.figma.com/design/${mapping.fileKey}/?node-id=${nodeId.replace(":", "-")}`;

const expand = (text: string, depth = 0): string =>
  depth > 5 ? text : text.replace(/\{(\w+)\}/g, (m, k: string) => (mapping.vars?.[k] !== undefined ? expand(mapping.vars[k], depth + 1) : m));

const pages = mapping.pages
  .filter((p) => !only || only.includes(p.name.toLowerCase()))
  .map((p) => ({ ...p, path: expand(p.path) }));
// Anything still holding a <placeholder> (path or steps) waits until it's filled in.
const placeholder = (p: PageEntry) => JSON.stringify({ ...p, verify: undefined }).match(/<[^>]+>/)?.[0];
const skipped = pages.filter((p) => placeholder(p));
const todo = pages.filter((p) => !skipped.includes(p));

for (const p of skipped) console.log(`↷ skip  ${p.name} — fill in ${placeholder(p)} in ${file}`);
for (const p of todo.filter((p) => p.verify)) console.log(`⚠ check ${p.name} — ${p.verify}`);

async function main() {
  const existing = await listProjects();
  const plans = todo.map((page) => {
    const name = `${mapping.namePrefix ?? ""}${page.name}`;
    const breakpoints: Breakpoint[] = (["mobile", "tablet", "desktop"] as const)
      .filter((id) => page[id])
      .map((id) => {
      const own = page[`${id}Steps`];
      return { id, ...BP_DEFAULTS[id], figmaNodeId: page[id], ...(own ? { steps: CaptureStepsSchema.parse(own) } : {}) };
    });
    if (page.steps) CaptureStepsSchema.parse(page.steps);
    if (page.area && !["page", "viewport"].includes(page.area)) throw new Error(`${page.name}: area must be "page" or "viewport"`);
    if (!breakpoints.length) throw new Error(`${page.name}: no mobile/tablet/desktop frame id`);
    const siteUrl = new URL(page.path, mapping.siteBase).toString();
    return { page, name, siteUrl, breakpoints, current: existing.find((p) => p.name === name) };
  });

  for (const p of plans) {
    const bps = p.breakpoints.map((b) => `${b.id} ${b.figmaNodeId}${b.steps ? ` +${b.steps.length} steps` : ""}`).join(", ");
    const extra = `${p.page.steps ? ` · ${p.page.steps.length} steps` : ""}${p.page.area === "viewport" ? " · viewport" : ""}`;
    console.log(`${p.current ? "↻ update" : "+ create"} ${p.name}  ${p.siteUrl}  [${bps}]${extra}`);
  }
  if (dryRun) {
    console.log(`\nDry run — ${plans.length} project(s), nothing written.`);
    process.exit(0);
  }

  // Fetch every frame up front in batches: a handful of API calls in total.
  const frames = new Map<string, Awaited<ReturnType<typeof fetchFigmaFrames>>[number]>();
  if (!noFetch) {
    const ids = [...new Set(plans.flatMap((p) => p.breakpoints.map((b) => b.figmaNodeId!)))];
    console.log(`\nFetching ${ids.length} frame(s) from Figma…`);
    const keepClipped = plans.filter((p) => p.page.area === "viewport").flatMap((p) => p.breakpoints.map((b) => b.figmaNodeId!));
    for (const f of await fetchFigmaFrames(mapping.fileKey, ids, { keepClipped })) frames.set(f.nodeId, f);
  }

  const now = new Date().toISOString();
  for (const plan of plans) {
    const desktop = plan.breakpoints.find((b) => b.id === "desktop");
    const project: Project = plan.current ?? {
      id: newId(10),
      name: plan.name,
      siteUrl: plan.siteUrl,
      viewport: { width: plan.breakpoints[0].width, height: 900 },
      designSource: "figma",
      changes: [],
      pullRequests: [],
      createdAt: now,
      updatedAt: now,
    };
    project.siteUrl = plan.siteUrl;
    project.designSource = "figma";
    project.figma = { fileKey: mapping.fileKey, nodeId: desktop?.figmaNodeId ?? "", url: figmaUrl(plan.breakpoints[0].figmaNodeId!) };
    project.repo = project.repo ?? parseRepo(mapping.repo, mapping.baseBranch);
    project.steps = plan.page.steps;
    project.captureArea = plan.page.area;
    project.ignoreContent = mapping.ignoreContent;
    project.captureCss = [mapping.captureCss, plan.page.captureCss].filter(Boolean).join("\n") || undefined;

    for (const bp of plan.breakpoints) {
      const frame = frames.get(bp.figmaNodeId!);
      if (!frame) {
        const prev = project.breakpoints?.find((b) => b.id === bp.id && b.figmaNodeId === bp.figmaNodeId);
        if (prev) Object.assign(bp, { width: prev.width, height: prev.height });
        continue;
      }
      bp.width = Math.round(frame.root.absoluteBoundingBox?.width ?? bp.width);
      // Screen height for the capture viewport: the clipped frame's height, or the
      // frame itself when it is screen-sized (full-length frames keep the default).
      const frameHeight = frame.unclipped?.frameHeight ?? Math.round(frame.root.absoluteBoundingBox?.height ?? 0);
      const scrolls = !!frame.unclipped && frame.unclipped.contentHeight > frame.unclipped.frameHeight;
      if (scrolls || (frameHeight >= 560 && frameHeight <= 1100)) bp.height = frameHeight;
      await saveAsset(project.id, assetName(bp.id, "figma.json"),
        Buffer.from(JSON.stringify({ nodes: { [frame.nodeId]: { document: frame.root } } })));
      await saveAsset(project.id, assetName(bp.id, "design.png"), frame.png);
      const tall = frame.unclipped && frame.unclipped.contentHeight > frame.unclipped.frameHeight ? ` (unclipped ${frame.unclipped.frameHeight}→${frame.unclipped.contentHeight}px)` : "";
      console.log(`  ✓ ${plan.name} · ${bp.name} ${bp.width}px${tall}`);
    }
    project.breakpoints = plan.breakpoints;
    await saveProject(project);
  }
  console.log(`\nDone — ${plans.length} project(s). Open DesignSync and pick one from the home page.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
