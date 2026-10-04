import { describe, expect, it } from "vitest";
import { computeGaps } from "@/lib/diff";
import { alignSections, liveBoxToDesign, shiftDesignToLive } from "@/lib/sections";
import type { DesignNode, DomNode, Match } from "@/lib/types";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const dn = (id: string, parentId: string | undefined, depth: number, b: ReturnType<typeof box>, text?: string): DesignNode => ({
  id, name: id, type: text ? "TEXT" : "FRAME", box: b, text, depth, parentId, meaningful: !!text,
  style: { opacity: 1, fontSize: 20, lineHeight: 24, textAlign: "left" },
});
const live = (id: string, parentId: string | undefined, depth: number, b: ReturnType<typeof box>, tag = "div", text?: string): DomNode => ({
  id, selector: `#${id}`, tag, classes: [], box: b, text, textBox: text ? b : undefined, depth, parentId, isImage: false,
  margin: { top: 0, right: 0, bottom: 0, left: 0 }, style: { opacity: 1, fontSize: 20, lineHeight: 24, textAlign: "left" },
});

// Design: three 400px sections. Live: the middle one is 250px, so the third starts 150px higher.
const design = [
  dn("frame", undefined, 0, box(0, 0, 375, 1200)),
  dn("A", "frame", 1, box(0, 0, 375, 400)), dn("a", "A", 2, box(20, 40, 200, 24), "Alpha"),
  dn("B", "frame", 1, box(0, 400, 375, 400)), dn("b", "B", 2, box(20, 440, 200, 24), "Bravo"),
  dn("C", "frame", 1, box(0, 800, 375, 400)), dn("c", "C", 2, box(20, 840, 200, 24), "Charlie"),
];
const dom = [
  live("body", undefined, 0, box(0, 0, 375, 1050), "body"),
  live("main", "body", 1, box(0, 0, 375, 1050), "main"),
  live("SA", "main", 2, box(0, 0, 375, 400), "section"), live("ta", "SA", 3, box(20, 40, 200, 24), "h2", "Alpha"),
  live("SB", "main", 2, box(0, 400, 375, 250), "section"), live("tb", "SB", 3, box(20, 440, 200, 24), "h2", "Bravo"),
  live("SC", "main", 2, box(0, 650, 375, 400), "section"), live("tc", "SC", 3, box(20, 690, 200, 24), "h2", "Charlie"),
];
const matches: Match[] = [
  { designId: "a", domId: "ta", score: 1, method: "text" },
  { designId: "b", domId: "tb", score: 1, method: "text" },
  { designId: "c", domId: "tc", score: 1, method: "text" },
];

describe("section alignment", () => {
  const pairs = alignSections(design, dom, matches);

  it("pairs each design section with its live section", () => {
    expect(pairs.map((p) => [p.selector, p.live])).toEqual([
      ["#SA", { top: 0, bottom: 400 }], ["#SB", { top: 400, bottom: 650 }], ["#SC", { top: 650, bottom: 1050 }],
    ]);
  });

  it("reports the short section once and no offsets below it", () => {
    const gaps = computeGaps(design, dom, matches, { sections: pairs });
    expect(gaps.filter((g) => g.property === "section height").map((g) => [g.label, g.expected, g.actual]))
      .toEqual([["Section: Bravo", "400px", "250px"]]);
    expect(gaps.filter((g) => g.category === "position")).toEqual([]);
    // Without sections, the third section's title looks 150px off.
    expect(computeGaps(design, dom, matches).some((g) => g.category === "position" && g.delta === 150)).toBe(true);
  });

  it("maps boxes between the live page and the design grid", () => {
    expect(liveBoxToDesign(box(20, 690, 10, 10), pairs)?.y).toBe(840);
    expect(shiftDesignToLive(design, pairs).find((n) => n.id === "c")?.box.y).toBe(690);
  });
});
