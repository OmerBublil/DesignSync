import { describe, expect, it } from "vitest";
import { iou, matchNodes, normText, textSimilarity } from "@/lib/match";
import { design, dom } from "./fixtures";

describe("text matching", () => {
  it("normalises text (case, punctuation, unicode incl. Hebrew)", () => {
    expect(normText("  Ship INSIGHTS — fast!  ")).toBe("ship insights fast");
    expect(normText("שלום, עולם")).toBe("שלום עולם");
  });

  it("scores similar strings highly and different strings low", () => {
    expect(textSimilarity("start free trial", "start free trial")).toBe(1);
    expect(textSimilarity("start free trial", "start your free trial")).toBeGreaterThan(0.75);
    expect(textSimilarity("pricing", "customers")).toBeLessThan(0.3);
  });

  it("computes intersection over union", () => {
    expect(iou({ x: 0, y: 0, width: 10, height: 10 }, { x: 0, y: 0, width: 10, height: 10 })).toBe(1);
    expect(iou({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 0, width: 10, height: 10 })).toBeCloseTo(1 / 3, 5);
    expect(iou({ x: 0, y: 0, width: 10, height: 10 }, { x: 50, y: 50, width: 10, height: 10 })).toBe(0);
  });
});

describe("matchNodes", () => {
  it("pairs text layers with the closest element that has the same copy", () => {
    const d = [design("t1", { type: "TEXT", text: "Get started", box: { x: 100, y: 500, width: 90, height: 20 } })];
    const live = [
      dom("far", { text: "Get started", box: { x: 100, y: 2000, width: 90, height: 20 } }),
      dom("near", { text: "Get started", box: { x: 104, y: 505, width: 90, height: 20 } }),
    ];
    const m = matchNodes(d, live);
    expect(m).toHaveLength(1);
    expect(m[0].domId).toBe("near");
  });

  it("lets one element match both a text layer and a filled shape (a button)", () => {
    const d = [
      design("label", { type: "TEXT", text: "Buy now", box: { x: 20, y: 12, width: 60, height: 16 } }),
      design("bg", { type: "RECTANGLE", style: { backgroundColor: "rgb(79, 70, 229)" }, box: { x: 0, y: 0, width: 100, height: 40 } }),
    ];
    const live = [dom("btn", { text: "Buy now", style: { backgroundColor: "rgb(79, 70, 229)" }, box: { x: 0, y: 0, width: 100, height: 40 } })];
    const m = matchNodes(d, live);
    expect(m.map((x) => x.designId).sort()).toEqual(["bg", "label"]);
    expect(new Set(m.map((x) => x.domId))).toEqual(new Set(["btn"]));
  });
});
