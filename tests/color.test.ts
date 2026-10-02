import { describe, expect, it } from "vitest";
import { colorDistance, cssToHex, deltaE, parseColor } from "@/lib/color";

describe("color", () => {
  it("parses hex, short hex and rgb(a)", () => {
    expect(parseColor("#4f46e5")).toEqual({ r: 79, g: 70, b: 229, a: 1 });
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("rgba(0, 0, 0, 0.5)")).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseColor("transparent")?.a).toBe(0);
    expect(parseColor("nonsense")).toBeNull();
  });

  it("converts any css color to hex", () => {
    expect(cssToHex("rgb(99, 102, 241)")).toBe("#6366f1");
  });

  it("CIEDE2000: identical = 0, black vs white ≈ 100, similar brand colors are noticeable", () => {
    const c = parseColor("#4f46e5")!;
    expect(deltaE(c, c)).toBeCloseTo(0, 5);
    expect(deltaE(parseColor("#000")!, parseColor("#fff")!)).toBeGreaterThan(95);
    const brand = colorDistance("#4f46e5", "#6366f1")!;
    expect(brand).toBeGreaterThan(3);
    expect(brand).toBeLessThan(15);
  });

  it("treats translucent colors as composited over white", () => {
    expect(colorDistance("rgba(0,0,0,0)", "#ffffff")).toBeCloseTo(0, 5);
  });
});
