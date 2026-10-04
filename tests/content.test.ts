import { describe, expect, it } from "vitest";
import { computeGaps } from "@/lib/diff";
import { matchNodes } from "@/lib/match";
import { pixelDiff } from "@/lib/pixel";
import { PNG } from "pngjs";
import type { DesignNode, DomNode, StyleSnapshot } from "@/lib/types";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const style = (s: Partial<StyleSnapshot>): StyleSnapshot => ({ opacity: 1, ...s });
const dText = (id: string, text: string, y: number, h = 32, fontSize = 24): DesignNode => ({
  id, name: id, type: "TEXT", box: box(20, y, 335, h), text, depth: 1, parentId: "root", meaningful: true,
  style: style({ fontSize, fontWeight: 700, lineHeight: 32, textAlign: "right", color: "rgb(0, 0, 0)" }),
});
const lText = (id: string, text: string, y: number, h = 28, fontSize = 24, x = 40): DomNode => ({
  id, selector: `#${id}`, tag: "h2", classes: [], box: box(20, y - 2, 335, h + 4), text, textBox: box(x, y, 355 - x, h),
  depth: 2, isImage: false, margin: { top: 0, right: 0, bottom: 0, left: 0 },
  style: style({ fontSize, fontWeight: 700, lineHeight: 32, textAlign: "right", color: "rgb(0, 0, 0)" }),
});

describe("design-only comparison (ignoreContent)", () => {
  // Title copy differs (CMS) and wraps to two lines; the paragraph below follows it.
  const design = [dText("t", "מסורת של תנועה", 100), dText("p", "הסבר קטן למה זה טוב", 160, 32, 16)];
  const live = [lText("T", "רכבים נכנסים לכל מקום, בכל שעה ובכל מזג אוויר", 104, 60), lText("P", "טקסט אחר מה-CMS", 201, 18, 16, 120)];

  it("pairs text by role and place when the words differ", () => {
    expect(matchNodes(design, live)).toHaveLength(0);
    const m = matchNodes(design, live, { ignoreContent: true });
    expect(m.map((x) => [x.designId, x.domId, x.method])).toEqual([["t", "T", "slot"], ["p", "P", "slot"]]);
  });

  it("reports no copy changes, and no offset caused by longer copy above", () => {
    const m = matchNodes(design, live, { ignoreContent: true });
    const gaps = computeGaps(design, live, m, { ignoreContent: true });
    expect(gaps.filter((g) => g.property === "text content")).toHaveLength(0);
    expect(gaps.filter((g) => g.category === "position")).toEqual([]);
  });

  it("still reports typography differences", () => {
    const bigger = [lText("T", "כותרת אחרת לגמרי", 104, 28, 28)];
    const m = matchNodes([design[0]], bigger, { ignoreContent: true });
    const gaps = computeGaps([design[0]], bigger, m, { ignoreContent: true });
    expect(gaps.some((g) => g.property === "font-size")).toBe(true);
  });

  it("leaves masked areas out of the pixel diff", () => {
    const img = (rgb: number[]) => { const p = new PNG({ width: 10, height: 10 }); for (let i = 0; i < 400; i += 4) p.data.set([...rgb, 255], i); return PNG.sync.write(p); };
    expect(pixelDiff(img([0, 0, 0]), img([255, 255, 255])).percent).toBe(100);
    expect(pixelDiff(img([0, 0, 0]), img([255, 255, 255]), 8000, [box(0, 0, 10, 5)]).percent).toBe(50);
  });
});
