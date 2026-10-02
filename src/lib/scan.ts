// Orchestrates a full scan: design import → live capture → matching →
// gap detection → pixel diff. AI review is a separate, optional step.
import { captureSite } from "./capture";
import { extractDesignFromImage } from "./claude";
import { changesToCss, computeGaps } from "./diff";
import { extractRootFromJson, fetchFigmaFrame, figmaToDesignNodes } from "./figma";
import { matchNodes } from "./match";
import { pixelDiff, pngSize } from "./pixel";
import { newId, saveScan, saveScanFile, updateProject } from "./store";
import type { DesignNode, Project, Scan } from "./types";

export interface ScanInput {
  project: Project;
  /** Uploaded design PNG (image source, or companion of figma-json). */
  designImage?: Buffer;
  /** Uploaded Figma JSON (figma-json source). */
  figmaJson?: unknown;
  /** Capture with the current change set applied (verifies fixes). */
  withChanges?: boolean;
}

export async function runScan({ project, designImage, figmaJson, withChanges }: ScanInput): Promise<Scan> {
  const warnings: string[] = [];
  let designNodes: DesignNode[];
  let designPng: Buffer;
  let designWidth: number, designHeight: number;

  // ---- 1. Target design ----
  if (project.designSource === "figma") {
    if (!project.figma) throw new Error("Project has no Figma link.");
    const { root, png } = await fetchFigmaFrame(project.figma);
    const parsed = figmaToDesignNodes(root);
    designNodes = parsed.nodes;
    designPng = png;
    designWidth = parsed.width;
    designHeight = parsed.height;
  } else if (project.designSource === "figma-json") {
    if (!figmaJson || !designImage) throw new Error("Upload both the Figma JSON export and the frame PNG.");
    const parsed = figmaToDesignNodes(extractRootFromJson(figmaJson));
    designNodes = parsed.nodes;
    designPng = designImage;
    designWidth = parsed.width;
    designHeight = parsed.height;
  } else {
    if (!designImage) throw new Error("Upload a PNG of the target design.");
    designPng = designImage;
    const size = pngSize(designImage);
    designWidth = size.width;
    designHeight = size.height;
    designNodes = await extractDesignFromImage(designImage);
    warnings.push("Design spec was extracted from an image by Claude — measurements are approximate.");
  }

  // The live page is rendered at the design's width so coordinates line up 1:1.
  const viewport = { width: Math.round(designWidth) || project.viewport.width, height: project.viewport.height };
  const pngDims = pngSize(designPng);
  if (Math.abs(pngDims.width - viewport.width) > 2) {
    warnings.push(`Design image is ${pngDims.width}px wide but the frame is ${viewport.width}px — export at 1x.`);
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
    p.viewport = viewport;
  });
  return scan;
}
