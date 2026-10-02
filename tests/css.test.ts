import { describe, expect, it } from "vitest";
import { PRESET_BREAKPOINTS, assetName } from "@/lib/breakpoints";
import { changesToCss, mediaFor, upsert } from "@/lib/css";
import { fidelityScore } from "@/lib/score";
import type { Change } from "@/lib/types";

const ch = (p: Partial<Change>): Change => ({ id: Math.random().toString(), selector: ".a", property: "color", value: "red", source: "manual", createdAt: "", ...p });

describe("change sets", () => {
  it("generates grouped CSS and wraps scoped changes in media queries", () => {
    const css = changesToCss([
      ch({ selector: ".a", property: "color", value: "#000" }),
      ch({ selector: ".a", property: "font-size", value: "56px" }),
      ch({ selector: ".h1", property: "font-size", value: "34px", media: "(max-width: 612px)" }),
    ]);
    expect(css).toContain(".a {\n  color: #000 !important;\n  font-size: 56px !important;\n}");
    expect(css).toContain("@media (max-width: 612px) {\n  .h1 {\n    font-size: 34px !important;");
  });

  it("upserts by selector + property + media and keeps the original value", () => {
    let list = upsert([], [ch({ value: "red", previous: "blue" })]);
    list = upsert(list, [ch({ value: "green" })]);
    list = upsert(list, [ch({ value: "pink", media: "(max-width: 600px)" })]);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ value: "green", previous: "blue" });
  });

  it("computes non-overlapping media ranges per breakpoint", () => {
    const [desktop, tablet, mobile] = PRESET_BREAKPOINTS;
    expect(mediaFor(mobile, PRESET_BREAKPOINTS)).toBe("(max-width: 612px)");
    expect(mediaFor(tablet, PRESET_BREAKPOINTS)).toBe("(min-width: 613px) and (max-width: 1137px)");
    expect(mediaFor(desktop, PRESET_BREAKPOINTS)).toBe("(min-width: 1138px)");
    expect(mediaFor(desktop, [desktop])).toBeUndefined();
    expect(assetName("desktop", "design.png")).toBe("design.png");
    expect(assetName("mobile", "figma.json")).toBe("figma-mobile.json");
  });
});

describe("fidelity score", () => {
  it("penalises open gaps by severity and pixel mismatch, ignoring fixed ones", () => {
    expect(fidelityScore([], 0)).toBe(100);
    expect(fidelityScore([{ status: "open", severity: "high" }, { status: "open", severity: "medium" }], 5)).toBe(86);
    expect(fidelityScore([{ status: "fixed", severity: "high" }], 0)).toBe(100);
    expect(fidelityScore(Array(80).fill({ status: "open", severity: "high" }), 50)).toBe(0);
  });
});
