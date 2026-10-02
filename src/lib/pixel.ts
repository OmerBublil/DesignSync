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
