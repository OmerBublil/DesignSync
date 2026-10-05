// Mobile (and some desktop) Figma frames are drawn at one screen's height
// (e.g. 375×812) with "clip content" on, while the page content keeps going
// far below and scrolls in the prototype. Rendering such a frame through the
// REST API returns only the first screen, so a full-page comparison against
// the live site would see everything below the fold as "missing".
//
// This module "unclips" a frame: it measures the real content height, moves
// bottom-anchored fixed elements (sticky CTA bars) to the bottom of the page —
// which is where Playwright's full-page screenshot puts `position: fixed;
// bottom: 0` elements — and composites the frame from renders of its direct
// children so the design PNG covers the whole page.
import { PNG } from "pngjs";
import type { FigmaNode } from "./figma";

export interface UnclipLayer {
  id: string;
  /** Where the child's render goes, relative to the frame's top-left. */
  x: number;
  y: number;
}

export interface UnclipResult {
  /** Deep copy of the frame with full content height and shifted fixed elements. */
  root: FigmaNode;
  frameHeight: number;
  contentHeight: number;
  /** True when content overflows the frame (down or sideways) and the frame must be composited. */
  clipped: boolean;
  /** Direct children to render, in z-order (bottom first). */
  layers: UnclipLayer[];
  /** Frame background as RGBA 0-255. */
  background: [number, number, number, number];
}

type Rect = { x: number; y: number; width: number; height: number };

const isFixed = (n: FigmaNode) => n.scrollBehavior === "FIXED" || n.isFixedPosition === true;

function shiftY(n: FigmaNode, dy: number) {
  if (n.absoluteBoundingBox) n.absoluteBoundingBox = { ...n.absoluteBoundingBox, y: n.absoluteBoundingBox.y + dy };
  if (n.absoluteRenderBounds) n.absoluteRenderBounds = { ...n.absoluteRenderBounds, y: n.absoluteRenderBounds.y + dy };
  for (const c of n.children ?? []) shiftY(c, dy);
}

function frameBackground(root: FigmaNode): [number, number, number, number] {
  const solid = (root.fills ?? []).find((f) => f.visible !== false && f.type === "SOLID" && f.color);
  if (!solid?.color) return [255, 255, 255, 255];
  const c = (v: number) => Math.round(v * 255);
  const a = (solid.color.a ?? 1) * (solid.opacity ?? 1);
  // Composite a translucent frame fill over white, like Figma's canvas export.
  const over = (v: number) => Math.round(c(v) * a + 255 * (1 - a));
  return [over(solid.color.r), over(solid.color.g), over(solid.color.b), 255];
}

/**
 * `keepHeight`: for one-screen states (popups) — still composite sideways
 * overflow away, but keep the frame's own height and fixed layers in place.
 */
export function unclipFrame(input: FigmaNode, opts: { keepHeight?: boolean } = {}): UnclipResult {
  const root: FigmaNode = structuredClone(input);
  const origin = root.absoluteBoundingBox;
  const background = frameBackground(root);
  if (!origin) return { root, frameHeight: 0, contentHeight: 0, clipped: false, layers: [], background };

  const frameHeight = Math.round(origin.height);
  const visible = (root.children ?? []).filter((c) => c.visible !== false && c.absoluteBoundingBox);
  const bottomOf = (r: Rect) => r.y + r.height - origin.y;

  // Fixed elements don't add scroll height.
  let contentBottom = frameHeight;
  for (const c of visible) {
    if (isFixed(c)) continue;
    contentBottom = Math.max(contentBottom, bottomOf(c.absoluteBoundingBox!));
  }
  const contentHeight = opts.keepHeight ? frameHeight : Math.round(contentBottom);
  // Layers poking out sideways (off-canvas carousel slides, stray frames) would
  // widen a render of the frame itself — and with "clip content" off, Figma
  // renders the whole overflow. Compositing keeps the output frame-sized.
  const overflowsSideways = visible.some((c) => {
    const bb = c.absoluteBoundingBox!;
    return bb.x < origin.x - 1 || bb.x + bb.width > origin.x + origin.width + 1;
  });
  // Even a one-screen state composites when content hangs below: a render of a
  // frame with "clip content" off would include it.
  const clipped = Math.round(contentBottom) > frameHeight + 1 || overflowsSideways;

  if (clipped && contentHeight > frameHeight) {
    const delta = contentHeight - frameHeight;
    for (const c of visible) {
      const bb = c.absoluteBoundingBox!;
      const top = bb.y - origin.y;
      // A fixed element in the lower half of the screen sticks to the bottom.
      if (isFixed(c) && top > frameHeight / 2) shiftY(c, delta);
    }
    root.absoluteBoundingBox = { ...origin, height: contentHeight };
    if (root.absoluteRenderBounds) root.absoluteRenderBounds = { ...root.absoluteRenderBounds, height: contentHeight };
  }

  const layers: UnclipLayer[] = visible.map((c) => {
    // Renders cover the render bounds (they include shadows); fall back to the layout box.
    const r = c.absoluteRenderBounds ?? c.absoluteBoundingBox!;
    return { id: c.id, x: Math.round(r.x - origin.x), y: Math.round(r.y - origin.y) };
  });

  return { root, frameHeight, contentHeight, clipped, layers, background };
}

/** Composites child renders onto a full-height canvas (source-over alpha blending). */
export function compositeLayers(
  width: number,
  height: number,
  background: [number, number, number, number],
  layers: UnclipLayer[],
  renders: Map<string, Buffer>
): Buffer {
  const W = Math.round(width), H = Math.round(height);
  const out = new PNG({ width: W, height: H });
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = background[0]; d[i + 1] = background[1]; d[i + 2] = background[2]; d[i + 3] = background[3];
  }
  for (const layer of layers) {
    const buf = renders.get(layer.id);
    if (!buf) continue;
    const src = PNG.sync.read(buf);
    const x0 = Math.max(0, layer.x), y0 = Math.max(0, layer.y);
    const x1 = Math.min(W, layer.x + src.width), y1 = Math.min(H, layer.y + src.height);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const si = ((y - layer.y) * src.width + (x - layer.x)) * 4;
        const di = (y * W + x) * 4;
        const sa = src.data[si + 3] / 255;
        if (sa === 0) continue;
        const da = d[di + 3] / 255;
        const oa = sa + da * (1 - sa);
        for (let k = 0; k < 3; k++) {
          d[di + k] = Math.round((src.data[si + k] * sa + d[di + k] * da * (1 - sa)) / oa);
        }
        d[di + 3] = Math.round(oa * 255);
      }
    }
  }
  return PNG.sync.write(out);
}
