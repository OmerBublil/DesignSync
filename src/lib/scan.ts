// Orchestrates a full scan for one breakpoint: design import → live capture →
// matching → gap detection → pixel diff → score. AI review is a separate step.
import { assetName, findBreakpoint } from "./breakpoints";
import { captureSite } from "./capture";
import { extractDesignFromImage } from "./claude";
import { changesToCss, computeGaps } from "./diff";
import { extractRootFromJson, fetchFigmaFrame, figmaToDesignNodes } from "./figma";
import { matchNodes } from "./match";
import { pixelDiff, pngSize } from "./pixel";
import { fidelityScore } from "./score";
import { newId, readAsset, saveAsset, saveScan, saveScanFile, updateProject } from "./store";
import type { DesignNode, Project, Scan } from "./types";

export interface ScanInput {
  project: Project;
  breakpointId?: string;
  /** Capture with the current change set applied (verifies fixes). */
  withChanges?: boolean;
  /** Figma projects: ignore the cached design and fetch it again from the API. */
  refreshDesign?: boolean;
}

export async function runScan({ project, breakpointId, withChanges, refreshDesign }: ScanInput): Promise<Scan> {
  const bp = findBreakpoint(project, breakpointId);
  const warnings: string[] = [];
  let designNodes: DesignNode[];
  let designPng: Buffer;
  let designWidth: number, designHeight: number;

  // Uploaded / cached design assets for this breakpoint.
  const cachedPng = (await readAsset(project.id, assetName(bp.id, "design.png"))) ?? undefined;
  const cachedJsonBuf = await readAsset(project.id, assetName(bp.id, "figma.json"));
  const cachedJson = cachedJsonBuf ? JSON.parse(cachedJsonBuf.toString("utf8")) : undefined;

  // ---- 1. Target design ----
  if (project.designSource === "figma" || project.designSource === "figma-json") {
    let root, png: Buffer;
    if (cachedJson && cachedPng && !(refreshDesign && project.designSource === "figma")) {
      // Cached (or plugin-exported) copy — saves the very limited Figma API quota.
      root = extractRootFromJson(cachedJson);
      png = cachedPng;
      if (project.designSource === "figma") {
        warnings.push("Using the cached Figma design. Use “Refresh from Figma” after the design changes.");
      }
    } else if (project.designSource === "figma") {
      if (!project.figma) throw new Error("Project has no Figma link.");
      const nodeId = bp.figmaNodeId || (bp.id === "desktop" ? project.figma.nodeId : "");
      if (!nodeId && bp.id !== "desktop") {
        throw new Error(`No Figma frame set for ${bp.name}. Add its frame link in Breakpoints, or upload a plugin export.`);
      }
      const fetched = await fetchFigmaFrame({ ...project.figma, nodeId });
      root = fetched.root;
      png = fetched.png;
      await saveAsset(project.id, assetName(bp.id, "figma.json"),
        Buffer.from(JSON.stringify({ nodes: { [fetched.nodeId]: { document: root } } })));
      await saveAsset(project.id, assetName(bp.id, "design.png"), png);
    } else {
      throw new Error(`Upload the Figma JSON export and the frame PNG for ${bp.name}.`);
    }
    const parsed = figmaToDesignNodes(root);
    designNodes = parsed.nodes;
    designPng = png;
    designWidth = parsed.width;
    designHeight = parsed.height;
  } else {
    if (!cachedPng) throw new Error(`Upload a PNG of the ${bp.name} design.`);
    designPng = cachedPng;
    const size = pngSize(cachedPng);
    designWidth = size.width;
    designHeight = size.height;
    designNodes = await extractDesignFromImage(cachedPng);
    warnings.push("Design spec was extracted from an image by Claude — measurements are approximate.");
  }

  // The live page is rendered at the design's width so coordinates line up 1:1.
  const viewport = { width: Math.round(designWidth) || bp.width, height: project.viewport.height };
  const pngDims = pngSize(designPng);
  if (Math.abs(pngDims.width - viewport.width) > 2) {
    warnings.push(`Design image is ${pngDims.width}px wide but the frame is ${viewport.width}px — export at 1x.`);
  }
  if (Math.abs(viewport.width - bp.width) > 2) {
    warnings.push(`${bp.name} is set to ${bp.width}px but the design frame is ${viewport.width}px wide.`);
  }

  // ---- 2. Live site ----
  const overrideCss = withChanges ? changesToCss(project.changes) : undefined;
  const capture = await captureSite({ url: project.siteUrl, viewport, overrideCss });
  if (capture.width > viewport.width + 2) warnings.push("The live page scrolls horizontally at this width (overflow).");

  // ---- 3. Match + diff ----
  const matches = matchNodes(designNodes, capture.nodes);
  const gaps = computeGaps(designNodes, capture.nodes, matches);
  const pix = pixelDiff(designPng, capture.screenshot);
  if (Math.abs(designHeight - capture.height) > 40) {
    warnings.push(`Page height differs: design ${Math.round(designHeight)}px vs live ${Math.round(capture.height)}px.`);
  }

  const scan: Scan = {
    id: newId(12),
    projectId: project.id,
    createdAt: new Date().toISOString(),
    viewport,
    breakpointId: bp.id,
    score: fidelityScore(gaps, pix.percent),
    withChanges: !!withChanges,
    designSize: { width: pngDims.width, height: pngDims.height },
    siteSize: pngSize(capture.screenshot),
    designNodes,
    domNodes: capture.nodes,
    matches,
    gaps,
    mismatchPercent: pix.percent,
    warnings,
  };

  await saveScanFile(scan.id, "design.png", designPng);
  await saveScanFile(scan.id, "site.png", capture.screenshot);
  await saveScanFile(scan.id, "diff.png", pix.diffPng);
  await saveScan(scan);
  await updateProject(project.id, (p) => {
    p.lastScanId = scan.id;
    p.lastScanByBreakpoint = { ...(p.lastScanByBreakpoint ?? {}), [bp.id]: scan.id };
    if (bp.id === "desktop" || !p.breakpoints?.length) p.viewport = viewport;
    p.scanHistory = [
      ...(p.scanHistory ?? []),
      {
        scanId: scan.id, breakpointId: bp.id, createdAt: scan.createdAt, score: scan.score,
        open: gaps.length, total: gaps.length, mismatchPercent: pix.percent, withChanges: !!withChanges,
      },
    ].slice(-100);
  });
  return scan;
}

/** Keeps the history entry of a scan in sync after gaps change status or Claude reviews it. */
export async function refreshScanSummary(scan: Scan) {
  scan.score = fidelityScore(scan.gaps, scan.mismatchPercent);
  await updateProject(scan.projectId, (p) => {
    const h = p.scanHistory?.find((x) => x.scanId === scan.id);
    if (h) {
      h.score = scan.score;
      h.open = scan.gaps.filter((g) => g.status === "open").length;
      h.total = scan.gaps.length;
    }
  });
}
