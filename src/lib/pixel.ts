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

export function pixelDiff(designPng: Buffer, sitePng: Buffer, maxHeight = 8000) {
  const a = PNG.sync.read(designPng);
  const b = PNG.sync.read(sitePng);
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height, maxHeight);
  const ca = crop(a, width, height), cb = crop(b, width, height);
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
