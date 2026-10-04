// Orchestrates a full scan for one breakpoint: design import → live capture →
// matching → gap detection → pixel diff → score. AI review is a separate step.
import { assetName, findBreakpoint } from "./breakpoints";
import { captureSite } from "./capture";
import { extractDesignFromImage } from "./claude";
import { changesToCss, computeGaps } from "./diff";
import { extractRootFromJson, fetchFigmaFrame, figmaToDesignNodes } from "./figma";
import { matchNodes } from "./match";
import { clipToViewport, resolveArea, resolveSteps } from "./steps";
import { alignSections, alignedLivePng, liveBoxToDesign, sectionSummary, shiftDesignToLive } from "./sections";
import { cropPng, pixelDiff, pngSize } from "./pixel";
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
  let unclippedScreen: number | undefined;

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
      const fetched = await fetchFigmaFrame({ ...project.figma, nodeId }, { keepClipped: resolveArea(project) === "viewport" });
      root = fetched.root;
      png = fetched.png;
      if (fetched.unclipped && fetched.unclipped.contentHeight > fetched.unclipped.frameHeight) {
        unclippedScreen = fetched.unclipped.frameHeight;
        warnings.push(
          `The Figma frame is ${fetched.unclipped.frameHeight}px tall but its content scrolls to ` +
            `${fetched.unclipped.contentHeight}px — rendered the full page for comparison.`
        );
      }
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
  // A viewport-only state's frame *is* the screen.
  const screenHeight = bp.height ?? unclippedScreen ??
    (resolveArea(project) === "viewport" ? Math.round(designHeight) : project.viewport.height);
  const viewport = { width: Math.round(designWidth) || bp.width, height: screenHeight };
  const pngDims = pngSize(designPng);
  if (Math.abs(pngDims.width - viewport.width) > 2) {
    warnings.push(`Design image is ${pngDims.width}px wide but the frame is ${viewport.width}px — export at 1x.`);
  }
  if (Math.abs(viewport.width - bp.width) > 2) {
    warnings.push(`${bp.name} is set to ${bp.width}px but the design frame is ${viewport.width}px wide.`);
  }

  // ---- 2. Live site ----
  const overrideCss = withChanges ? changesToCss(project.changes) : undefined;
  const area = resolveArea(project);
  const capture = await captureSite({
    url: project.siteUrl, viewport, overrideCss, steps: resolveSteps(project, bp), area, captureCss: project.captureCss,
  });
  if (area === "viewport") {
    // Popups: compare the visible screen only (the page under the overlay is out of scope).
    designNodes = clipToViewport(designNodes, viewport);
    designHeight = viewport.height;
    designPng = cropPng(designPng, viewport.height);
  }
  if (capture.width > viewport.width + 2) warnings.push("The live page scrolls horizontally at this width (overflow).");

  // ---- 3. Match + diff ----
  const ignoreContent = !!project.ignoreContent;
  // Off-canvas carousel slides and stray layers beside the frame aren't on
  // screen in either version; pairing them only produces sideways "offsets".
  const onScreen = (b: { x: number; width: number }, w: number) => b.x < w - 1 && b.x + b.width > 1;
  designNodes = designNodes.filter((n) => n.depth === 0 || onScreen(n.box, designWidth));
  capture.nodes = capture.nodes.filter((n) => onScreen(n.box, viewport.width));
  let matches = matchNodes(designNodes, capture.nodes, { ignoreContent });
  // Full pages are compared section by section (see lib/sections.ts).
  const sections = area === "page" ? alignSections(designNodes, capture.nodes, matches) : [];
  const usable = sections.filter((s) => s.live).length >= 2;
  // Second pass with every section moved to where it sits live, so shapes and
  // images pair with their counterpart rather than whatever is at the same
  // absolute height.
  if (usable) matches = matchNodes(shiftDesignToLive(designNodes, sections), capture.nodes, { ignoreContent });
  const gaps = computeGaps(designNodes, capture.nodes, matches, { ignoreContent, sections: usable ? sections : undefined });
  // Copy and photos are content: keep them out of the pixel score when they may differ.
  const toGrid = (box: { x: number; y: number; width: number; height: number }) =>
    usable ? liveBoxToDesign(box, sections) : box;
  const contentMask = ignoreContent
    ? [
        ...designNodes.filter((n) => n.meaningful && (n.type === "TEXT" || n.type === "IMAGE")).map((n) => n.box),
        ...capture.nodes.filter((n) => n.isImage).map((n) => toGrid(n.box)),
        ...capture.nodes.filter((n) => n.text).map((n) => toGrid(n.textBox ?? n.box)),
      ].filter((b): b is NonNullable<typeof b> => !!b)
    : [];
  // Compare against the live page re-stacked onto the design's sections, so a
  // shorter section shows up once, as grey, instead of shifting all below it.
  const alignedPng = usable ? alignedLivePng(capture.screenshot, pngSize(designPng), sections) : undefined;
  const pix = pixelDiff(designPng, alignedPng ?? capture.screenshot, undefined, contentMask);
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
    sections: usable ? sectionSummary(sections) : undefined,
    aligned: !!alignedPng,
    warnings,
  };

  await saveScanFile(scan.id, "design.png", designPng);
  await saveScanFile(scan.id, "site.png", capture.screenshot);
  if (alignedPng) await saveScanFile(scan.id, "site-aligned.png", alignedPng);
  await saveScanFile(scan.id, "diff.png", pix.diffPng);
  await saveScan(scan);
  await updateProject(project.id, (p) => {
    p.lastScanId = scan.id;
    p.lastScanByBreakpoint = { ...(p.lastScanByBreakpoint ?? {}), [bp.id]: scan.id };
    if (bp.id === "desktop" || !p.breakpoints?.length) p.viewport = viewport;
    if (unclippedScreen && !bp.height) {
      const stored = p.breakpoints?.find((b) => b.id === bp.id);
      if (stored) stored.height = unclippedScreen;
    }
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
