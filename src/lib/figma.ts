// Figma REST API integration: parses a Figma frame into normalized
// DesignNodes and renders the frame as a PNG.
import { config, ConfigError } from "./config";
import { compositeLayers, unclipFrame } from "./figma-unclip";
import type { DesignNode, DesignNodeType, FigmaRef, FigmaVersion, StyleSnapshot } from "./types";

const API = "https://api.figma.com/v1";

/** Accepts figma.com/design/KEY/..., /file/KEY/..., /proto/KEY/... with optional ?node-id=1-2 */
export function parseFigmaUrl(url: string): FigmaRef | null {
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith("figma.com")) return null;
    const m = u.pathname.match(/\/(?:design|file|proto|board)\/([A-Za-z0-9]+)/);
    if (!m) return null;
    const rawNode = u.searchParams.get("node-id") || "";
    return { fileKey: m[1], nodeId: rawNode.replace(/-/g, ":"), url };
  } catch {
    return null;
  }
}

export async function figmaFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = config.figmaToken();
  if (!token) throw new ConfigError("Figma", "FIGMA_TOKEN");
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: { "X-Figma-Token": token, ...(init.body ? { "content-type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after") || 0);
      const when = wait > 0 ? ` Figma says to retry in ${wait >= 3600 ? `${Math.ceil(wait / 3600)} hour(s)` : `${Math.ceil(wait / 60)} minute(s)`}.` : "";
      throw new Error(
        `Figma API rate limit reached — free Figma plans allow only a few file reads per month.${when} ` +
          `Workaround: in Figma run Plugins → Development → DesignSync → "Export selected frame for DesignSync", ` +
          `then click Upload (↑) here and choose the JSON + PNG.`
      );
    }
    if (res.status === 403 && body.includes("file_comments:write")) {
      throw new Error("Your Figma token can't post comments. Create a token with the \"Comments: Write\" scope and update FIGMA_TOKEN in .env.local.");
    }
    if (res.status === 403 && body.includes("file_versions:read")) {
      throw new Error("Your Figma token can't read version history. Create a token with the \"File versions: Read\" scope and update FIGMA_TOKEN in .env.local.");
    }
    if (res.status === 403 && body.includes("file_content:read")) {
      throw new Error("Your Figma token is missing the \"File content: Read only\" scope. Create a new token with that scope and update FIGMA_TOKEN in .env.local.");
    }
    throw new Error(`Figma API ${res.status}: ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

// ---- Minimal Figma node typings (only what we use) ----
interface FColor { r: number; g: number; b: number; a: number }
interface FPaint { type: string; visible?: boolean; opacity?: number; color?: FColor }
interface FRect { x: number; y: number; width: number; height: number }
export interface FigmaNode {
  id: string;
  name: string;
  type: string;
  visible?: boolean;
  children?: FigmaNode[];
  absoluteBoundingBox?: FRect | null;
  absoluteRenderBounds?: FRect | null;
  fills?: FPaint[];
  strokes?: FPaint[];
  strokeWeight?: number;
  cornerRadius?: number;
  rectangleCornerRadii?: number[];
  opacity?: number;
  characters?: string;
  style?: {
    fontFamily?: string;
    fontWeight?: number;
    fontSize?: number;
    lineHeightPx?: number;
    letterSpacing?: number;
    textAlignHorizontal?: string;
  };
  layoutMode?: "NONE" | "HORIZONTAL" | "VERTICAL";
  paddingLeft?: number;
  paddingRight?: number;
  paddingTop?: number;
  paddingBottom?: number;
  itemSpacing?: number;
  /** Frames: whether content outside the frame is hidden. */
  clipsContent?: boolean;
  /** "FIXED" for elements pinned while the prototype scrolls. */
  scrollBehavior?: "SCROLLS" | "FIXED" | "STICKY_SCROLLS";
  /** Plugin API name for the same flag (plugin exports). */
  isFixedPosition?: boolean;
}

const paintToCss = (p: FPaint): string | undefined => {
  if (!p.color) return undefined;
  const a = (p.color.a ?? 1) * (p.opacity ?? 1);
  const c = (v: number) => Math.round(v * 255);
  return a >= 1
    ? `rgb(${c(p.color.r)}, ${c(p.color.g)}, ${c(p.color.b)})`
    : `rgba(${c(p.color.r)}, ${c(p.color.g)}, ${c(p.color.b)}, ${Math.round(a * 100) / 100})`;
};

const VECTOR_TYPES = new Set(["VECTOR", "BOOLEAN_OPERATION", "ELLIPSE", "STAR", "LINE", "POLYGON", "REGULAR_POLYGON"]);
const CONTAINER_TYPES = new Set(["FRAME", "GROUP", "COMPONENT", "INSTANCE", "COMPONENT_SET", "SECTION"]);

/** Flattens a Figma frame into DesignNodes with coordinates relative to the frame. */
export function figmaToDesignNodes(root: FigmaNode): { nodes: DesignNode[]; width: number; height: number } {
  const origin = root.absoluteBoundingBox ?? { x: 0, y: 0, width: 0, height: 0 };
  const nodes: DesignNode[] = [];

  const walk = (n: FigmaNode, depth: number, parentId?: string, insideVector = false) => {
    if (n.visible === false) return;
    const bb = n.absoluteBoundingBox;
    if (!bb) return;
    const fills = (n.fills ?? []).filter((f) => f.visible !== false);
    const solid = fills.find((f) => f.type === "SOLID");
    const imageFill = fills.some((f) => f.type === "IMAGE");
    const stroke = (n.strokes ?? []).find((s) => s.visible !== false && s.type === "SOLID");

    let type: DesignNodeType = "OTHER";
    if (n.type === "TEXT") type = "TEXT";
    else if (imageFill) type = "IMAGE";
    else if (VECTOR_TYPES.has(n.type)) type = "VECTOR";
    else if (n.type === "RECTANGLE") type = "RECTANGLE";
    else if (CONTAINER_TYPES.has(n.type)) type = "FRAME";

    const style: StyleSnapshot = { opacity: n.opacity ?? 1 };
    if (type === "TEXT") {
      if (solid) style.color = paintToCss(solid);
      const s = n.style ?? {};
      style.fontFamily = s.fontFamily;
      style.fontSize = s.fontSize;
      style.fontWeight = s.fontWeight;
      style.lineHeight = s.lineHeightPx ? Math.round(s.lineHeightPx * 100) / 100 : undefined;
      style.letterSpacing = s.letterSpacing ?? 0;
      style.textAlign = s.textAlignHorizontal?.toLowerCase();
    } else {
      if (solid) style.backgroundColor = paintToCss(solid);
      if (stroke) {
        style.borderColor = paintToCss(stroke);
        style.borderWidth = n.strokeWeight ?? 1;
      }
      const radius = n.cornerRadius ?? n.rectangleCornerRadii?.[0];
      if (radius !== undefined) style.borderRadius = radius;
      if (n.layoutMode && n.layoutMode !== "NONE") {
        style.paddingTop = n.paddingTop ?? 0;
        style.paddingRight = n.paddingRight ?? 0;
        style.paddingBottom = n.paddingBottom ?? 0;
        style.paddingLeft = n.paddingLeft ?? 0;
        style.gap = n.itemSpacing ?? 0;
      }
    }

    // For text, prefer the tight render bounds horizontally (fixed-width text boxes
    // are often wider than the text itself), keep the layout box vertically.
    let x = bb.x, width = bb.width;
    if (type === "TEXT" && n.absoluteRenderBounds && style.textAlign !== "justified") {
      x = n.absoluteRenderBounds.x;
      width = n.absoluteRenderBounds.width;
    }

    const isRoot = n === root;
    const meaningful =
      !isRoot && !insideVector &&
      ((type === "TEXT" && !!n.characters?.trim()) ||
        type === "IMAGE" ||
        (type === "VECTOR" && bb.width >= 8 && bb.height >= 8) ||
        ((type === "RECTANGLE" || type === "FRAME") && (!!solid || !!stroke)) ||
        // Auto-layout frames carry spacing intent (padding / gap) worth checking.
        (type === "FRAME" && !!n.layoutMode && n.layoutMode !== "NONE" &&
          ((n.paddingTop ?? 0) + (n.paddingLeft ?? 0) + (n.itemSpacing ?? 0) > 0)));

    nodes.push({
      id: n.id,
      name: n.name,
      type,
      box: { x: x - origin.x, y: bb.y - origin.y, width, height: bb.height },
      text: type === "TEXT" ? n.characters?.replace(/\s+/g, " ").trim() : undefined,
      style,
      depth,
      parentId,
      meaningful,
    });

    if (type === "TEXT") return;
    const childInsideVector = insideVector || type === "VECTOR" || n.type === "BOOLEAN_OPERATION";
    for (const c of n.children ?? []) walk(c, depth + 1, n.id, childInsideVector);
  };

  walk(root, 0);
  return { nodes, width: origin.width, height: origin.height };
}

/** Extracts the root node from either a /files/:key/nodes response or a raw node. */
export function extractRootFromJson(json: unknown): FigmaNode {
  const j = json as { nodes?: Record<string, { document: FigmaNode }>; document?: FigmaNode; id?: string };
  if (j.nodes) {
    const first = Object.values(j.nodes)[0];
    if (first?.document) return first.document;
  }
  if (j.document && j.document.type !== "DOCUMENT") return j.document;
  if (j.id && (j as FigmaNode).type) return j as FigmaNode;
  throw new Error("Unrecognised Figma JSON. Export the response of GET /v1/files/:key/nodes?ids=<frame>.");
}

/** Finds the first top-level frame when the URL has no node-id. */
async function resolveDefaultFrame(fileKey: string): Promise<string> {
  const file = await figmaFetch<{ document: FigmaNode }>(`/files/${fileKey}?depth=2`);
  for (const page of file.document.children ?? []) {
    const frame = page.children?.find((c) => c.type === "FRAME" || c.type === "COMPONENT" || c.type === "SECTION");
    if (frame) return frame.id;
  }
  throw new Error("No frame found in the Figma file. Copy a link to a specific frame (right click → Copy link).");
}

export interface FetchedFrame {
  root: FigmaNode;
  png: Buffer;
  nodeId: string;
  /** Set when the frame clipped scrolling content and was rendered at full height. */
  unclipped?: { frameHeight: number; contentHeight: number };
}

const chunk = <T>(arr: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, i * size + size));

async function downloadRender(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed downloading Figma render (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/** Renders many nodes as 1x PNGs with as few /images calls as possible. */
async function renderNodes(fileKey: string, ids: string[]): Promise<Map<string, Buffer>> {
  const urls = new Map<string, string>();
  for (const part of chunk(ids, 100)) {
    const img = await figmaFetch<{ images: Record<string, string | null>; err?: string }>(
      `/images/${fileKey}?ids=${encodeURIComponent(part.join(","))}&format=png&scale=1`
    );
    if (img.err) throw new Error(`Figma could not render: ${img.err}`);
    for (const [id, url] of Object.entries(img.images)) if (url) urls.set(id, url);
  }
  const out = new Map<string, Buffer>();
  // Image URLs are plain S3 downloads (no API quota); fetch a few at a time.
  for (const part of chunk([...urls.entries()], 8)) {
    await Promise.all(part.map(async ([id, url]) => out.set(id, await downloadRender(url))));
  }
  return out;
}

/**
 * Fetches several frames of one file in a batch: one /nodes call per 10 frames
 * and one /images call per 100 renders, which matters on Figma plans with a
 * tiny API quota. Frames that clip scrolling content are rendered at full height.
 */
export async function fetchFigmaFrames(
  fileKey: string,
  nodeIds: string[],
  opts: { keepClipped?: Iterable<string> } = {}
): Promise<FetchedFrame[]> {
  // Viewport-only states (popups) are compared one screen at a time: keep them clipped.
  const keep = new Set(opts.keepClipped ?? []);
  const docs = new Map<string, FigmaNode>();
  for (const part of chunk(nodeIds, 10)) {
    const data = await figmaFetch<{ nodes: Record<string, { document: FigmaNode } | null> }>(
      `/files/${fileKey}/nodes?ids=${encodeURIComponent(part.join(","))}`
    );
    for (const id of part) {
      const entry = data.nodes[id];
      if (!entry) throw new Error(`Node ${id} was not found in the Figma file.`);
      docs.set(id, entry.document);
    }
  }

  const plans = nodeIds.map((id) => {
    const plan = unclipFrame(docs.get(id)!, { keepHeight: keep.has(id) });
    return { id, plan };
  });
  const renderIds = plans.flatMap(({ id, plan }) => (plan.clipped ? plan.layers.map((l) => l.id) : [id]));
  const renders = await renderNodes(fileKey, [...new Set(renderIds)]);

  return plans.map(({ id, plan }) => {
    if (!plan.clipped) {
      const png = renders.get(id);
      if (!png) throw new Error(`Figma could not render node ${id}`);
      return { root: docs.get(id)!, png, nodeId: id };
    }
    const width = plan.root.absoluteBoundingBox!.width;
    const png = compositeLayers(width, plan.contentHeight, plan.background, plan.layers, renders);
    return {
      root: plan.root, png, nodeId: id,
      unclipped: { frameHeight: plan.frameHeight, contentHeight: plan.contentHeight },
    };
  });
}

export async function fetchFigmaFrame(ref: FigmaRef, opts: { keepClipped?: boolean } = {}): Promise<FetchedFrame> {
  const nodeId = ref.nodeId || (await resolveDefaultFrame(ref.fileKey));
  const [frame] = await fetchFigmaFrames(ref.fileKey, [nodeId], { keepClipped: opts.keepClipped ? [nodeId] : [] });
  return frame;
}

interface FVersion { id: string; created_at: string; label?: string | null; description?: string | null; user?: { handle?: string } }

/**
 * Newest entry in the file's version history. Unlike /files and /images this
 * endpoint is cheap on the Figma quota, so it is safe to poll.
 */
export async function latestFigmaVersion(fileKey: string, namedOnly: boolean): Promise<FigmaVersion | null> {
  const data = await figmaFetch<{ versions: FVersion[] }>(`/files/${fileKey}/versions`);
  const v = data.versions.find((x) => !namedOnly || !!x.label?.trim());
  return v ? toVersion(v) : null;
}

export const toVersion = (v: FVersion): FigmaVersion => ({
  id: String(v.id),
  label: v.label?.trim() || undefined,
  description: v.description?.trim() || undefined,
  user: v.user?.handle,
  createdAt: v.created_at,
});
