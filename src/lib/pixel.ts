// Pixel-level comparison between the design render and the live screenshot.
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

export function pngSize(buf: Buffer) {
  const png = PNG.sync.read(buf);
  return { width: png.width, height: png.height };
}

function crop(png: PNG, width: number, height: number): PNG {
  if (png.width === width && png.height === height) return png;
  const out = new PNG({ width, height });
  PNG.bitblt(png, out, 0, 0, width, height, 0, 0);
  return out;
}

/** Crops a PNG to a vertical slice (used to send manageable images to Claude). */
export function cropPng(buf: Buffer, maxHeight: number, maxWidth = 4000): Buffer {
  const png = PNG.sync.read(buf);
  const w = Math.min(png.width, maxWidth), h = Math.min(png.height, maxHeight);
  if (w === png.width && h === png.height) return buf;
  return PNG.sync.write(crop(png, w, h));
}

type Rect = { x: number; y: number; width: number; height: number };

/** Paints rectangles a flat grey in both images so they don't count as differences. */
function maskBoth(a: PNG, b: PNG, rects: Rect[]) {
  for (const img of [a, b]) {
    for (const r of rects) {
      const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
      const x1 = Math.min(img.width, Math.ceil(r.x + r.width)), y1 = Math.min(img.height, Math.ceil(r.y + r.height));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * img.width + x) * 4;
          img.data[i] = img.data[i + 1] = img.data[i + 2] = 200;
          img.data[i + 3] = 255;
        }
      }
    }
  }
}

/**
 * `mask`: areas left out of the comparison in both images (copy and photos
 * when content may differ). The diff image shows them as flat grey.
 */
export function pixelDiff(designPng: Buffer, sitePng: Buffer, maxHeight = 8000, mask: Rect[] = []) {
  const a = PNG.sync.read(designPng);
  const b = PNG.sync.read(sitePng);
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height, maxHeight);
  const ca = crop(a, width, height), cb = crop(b, width, height);
  if (mask.length) {
    // crop() may return the decoded image itself; copy before painting.
    const copy = (p: PNG) => { const o = new PNG({ width: p.width, height: p.height }); p.data.copy(o.data); return o; };
    const ma = copy(ca), mb = copy(cb);
    maskBoth(ma, mb, mask);
    const diff = new PNG({ width, height });
    const mismatched = pixelmatch(ma.data, mb.data, diff.data, width, height, {
      threshold: 0.12, alpha: 0.25, diffColor: [255, 40, 90], diffColorAlt: [40, 140, 255],
    });
    return { diffPng: PNG.sync.write(diff), percent: Math.round((mismatched / (width * height)) * 10000) / 100, width, height };
  }
  const diff = new PNG({ width, height });
  const mismatched = pixelmatch(ca.data, cb.data, diff.data, width, height, {
    threshold: 0.12,
    alpha: 0.25,
    diffColor: [255, 40, 90],
    diffColorAlt: [40, 140, 255],
  });
  const percent = Math.round((mismatched / (width * height)) * 10000) / 100;
  return { diffPng: PNG.sync.write(diff), percent, width, height };
}

/** Crops a padded region around a box (used for gap thumbnails and reports). */
export function cropRegion(buf: Buffer, box: { x: number; y: number; width: number; height: number }, pad = 24, maxHeight = 360): Buffer {
  const png = PNG.sync.read(buf);
  const x0 = Math.max(0, Math.floor(box.x - pad));
  const y0 = Math.max(0, Math.floor(box.y - pad));
  const x1 = Math.min(png.width, Math.ceil(box.x + box.width + pad));
  const y1 = Math.min(png.height, Math.ceil(box.y + Math.min(box.height, maxHeight) + pad));
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(png, out, x0, y0, w, h, 0, 0);
  return PNG.sync.write(out);
}
