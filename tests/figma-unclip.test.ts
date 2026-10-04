import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import type { FigmaNode } from "@/lib/figma";
import { compositeLayers, unclipFrame } from "@/lib/figma-unclip";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

// A 375×812 mobile screen whose content scrolls to 2000px, with a fixed navbar
// at the top and a fixed CTA bar at the bottom of the screen.
const mobile: FigmaNode = {
  id: "1:1", name: "Home page", type: "FRAME", clipsContent: true,
  absoluteBoundingBox: box(100, 50, 375, 812),
  fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 } }],
  children: [
    { id: "1:2", name: "Hero", type: "FRAME", absoluteBoundingBox: box(100, 50, 375, 812) },
    {
      id: "1:3", name: "Content", type: "FRAME", absoluteBoundingBox: box(100, 862, 375, 1188),
      children: [{ id: "1:4", name: "Title", type: "TEXT", characters: "Hi", absoluteBoundingBox: box(116, 900, 100, 20) }],
    },
    { id: "1:5", name: "Navbar", type: "INSTANCE", scrollBehavior: "FIXED", absoluteBoundingBox: box(100, 50, 375, 70) },
    { id: "1:6", name: "Sticky button", type: "FRAME", scrollBehavior: "FIXED", absoluteBoundingBox: box(100, 750, 375, 112) },
    { id: "1:7", name: "Hidden", type: "FRAME", visible: false, absoluteBoundingBox: box(100, 5000, 375, 10) },
  ],
};

describe("unclipFrame", () => {
  it("measures scrolling content and ignores hidden and fixed layers", () => {
    const r = unclipFrame(mobile);
    expect(r.clipped).toBe(true);
    expect(r.frameHeight).toBe(812);
    expect(r.contentHeight).toBe(2000);
    expect(r.root.absoluteBoundingBox?.height).toBe(2000);
    expect(r.layers.map((l) => l.id)).toEqual(["1:2", "1:3", "1:5", "1:6"]);
  });

  it("moves bottom fixed bars to the page bottom and keeps top ones in place", () => {
    const r = unclipFrame(mobile);
    const byId = Object.fromEntries((r.root.children ?? []).map((c) => [c.id, c]));
    expect(byId["1:6"].absoluteBoundingBox?.y).toBe(750 + 1188);
    expect(byId["1:5"].absoluteBoundingBox?.y).toBe(50);
    expect(r.layers.find((l) => l.id === "1:6")).toMatchObject({ x: 0, y: 700 + 1188 });
    // Descendants of scrolling content are untouched.
    expect(byId["1:3"].children?.[0].absoluteBoundingBox?.y).toBe(900);
  });

  it("does not mutate the input and leaves frames that fit alone", () => {
    unclipFrame(mobile);
    expect(mobile.absoluteBoundingBox?.height).toBe(812);
    const fits = unclipFrame({ ...mobile, children: [mobile.children![0]] });
    expect(fits.clipped).toBe(false);
    expect(fits.contentHeight).toBe(812);
    // "Clip content" off still overflows in a render of the frame: composite it too.
    expect(unclipFrame({ ...mobile, clipsContent: false }).clipped).toBe(true);
  });

  it("composites frames with layers off to the side, even when the height fits", () => {
    const stray = { id: "9:1", name: "Slide", type: "FRAME", absoluteBoundingBox: box(-814, 100, 375, 300) };
    const r = unclipFrame({ ...mobile, clipsContent: false, children: [mobile.children![0], stray] });
    expect(r.clipped).toBe(true);
    expect(r.contentHeight).toBe(812);
    expect(r.layers.find((l) => l.id === "9:1")?.x).toBe(-914);
  });

  it("keeps the screen height for one-screen states", () => {
    const r = unclipFrame(mobile, { keepHeight: true });
    expect(r.clipped).toBe(true);
    expect(r.contentHeight).toBe(812);
    const cta = (r.root.children ?? []).find((c) => c.id === "1:6");
    expect(cta?.absoluteBoundingBox?.y).toBe(750);
  });
});

describe("compositeLayers", () => {
  const solid = (w: number, h: number, rgba: number[]) => {
    const p = new PNG({ width: w, height: h });
    for (let i = 0; i < p.data.length; i += 4) p.data.set(rgba, i);
    return PNG.sync.write(p);
  };

  it("paints the background and stacks layers in order with alpha", () => {
    const renders = new Map([
      ["a", solid(4, 4, [255, 0, 0, 255])],
      ["b", solid(4, 4, [0, 0, 255, 128])],
    ]);
    const png = PNG.sync.read(
      compositeLayers(6, 10, [255, 255, 255, 255], [{ id: "a", x: 0, y: 0 }, { id: "b", x: 2, y: 2 }, { id: "missing", x: 0, y: 0 }], renders)
    );
    const px = (x: number, y: number) => [...png.data.subarray((y * 6 + x) * 4, (y * 6 + x) * 4 + 4)];
    expect(png.height).toBe(10);
    expect(px(0, 0)).toEqual([255, 0, 0, 255]);
    expect(px(5, 9)).toEqual([255, 255, 255, 255]);
    const blended = px(3, 3); // half-transparent blue over red
    expect(blended[0]).toBeGreaterThan(120);
    expect(blended[2]).toBeGreaterThan(120);
    expect(px(5, 5)[0]).toBeGreaterThan(120); // blue over white stays light
  });
});
