import { describe, expect, it } from "vitest";
import { computeGaps } from "@/lib/diff";
import { matchNodes } from "@/lib/match";
import { design, dom } from "./fixtures";

const run = (d: ReturnType<typeof design>[], l: ReturnType<typeof dom>[]) => computeGaps(d, l, matchNodes(d, l));

describe("gap engine", () => {
  it("reports typography and color differences with exact CSS fixes", () => {
    const d = [design("h1", {
      type: "TEXT", text: "Hello world",
      style: { fontSize: 56, fontWeight: 700, lineHeight: 64, color: "rgb(15, 23, 42)", fontFamily: "Inter", letterSpacing: 0 },
      box: { x: 100, y: 100, width: 300, height: 64 },
    })];
    const l = [dom("title", {
      text: "Hello world",
      style: { fontSize: 52, fontWeight: 600, lineHeight: 60, color: "rgb(107, 114, 128)", fontFamily: "Inter, sans-serif", letterSpacing: 0 },
      box: { x: 100, y: 102, width: 290, height: 60 },
    })];
    const gaps = run(d, l);
    const byProp = Object.fromEntries(gaps.map((g) => [g.property, g]));
    expect(byProp["font-size"].suggestions).toEqual([{ property: "font-size", value: "56px" }]);
    expect(byProp["font-size"].severity).toBe("high");
    expect(byProp["font-weight"].suggestions[0].value).toBe("700");
    expect(byProp["line-height"]).toBeDefined();
    expect(byProp["color"].suggestions[0].value).toBe("#0f172a");
    expect(byProp["font-family"]).toBeUndefined(); // same first family
  });

  it("merges padding sides into one gap", () => {
    const d = [design("card", {
      type: "FRAME", style: { backgroundColor: "#f8fafc", paddingTop: 32, paddingRight: 32, paddingBottom: 32, paddingLeft: 32 },
      box: { x: 0, y: 0, width: 400, height: 200 },
    })];
    const l = [dom("c", {
      style: { backgroundColor: "#f8fafc", paddingTop: 24, paddingRight: 24, paddingBottom: 24, paddingLeft: 24 },
      box: { x: 0, y: 0, width: 400, height: 200 },
    })];
    const pad = run(d, l).filter((g) => g.category === "spacing");
    expect(pad).toHaveLength(1);
    expect(pad[0].property).toBe("padding");
    expect(pad[0].suggestions).toHaveLength(4);
  });

  it("does not blame a child for an offset caused by its parent's padding", () => {
    const d = [
      design("card", { type: "FRAME", style: { backgroundColor: "#eee", paddingTop: 32, paddingLeft: 32 }, box: { x: 0, y: 0, width: 400, height: 200 } }),
      design("icon", { type: "RECTANGLE", parentId: "card", style: { backgroundColor: "#4f46e5" }, box: { x: 32, y: 32, width: 40, height: 40 } }),
    ];
    const l = [
      dom("c", { style: { backgroundColor: "#eee", paddingTop: 24, paddingLeft: 24 }, box: { x: 0, y: 0, width: 400, height: 200 } }),
      dom("i", { parentId: "c", style: { backgroundColor: "#4f46e5" }, box: { x: 24, y: 24, width: 40, height: 40 } }),
    ];
    const gaps = run(d, l);
    expect(gaps.some((g) => g.category === "spacing")).toBe(true);
    expect(gaps.some((g) => g.category === "position")).toBe(false);
  });

  it("detects changed copy and missing text", () => {
    const d = [
      design("p", { type: "TEXT", text: "Share views, comment on charts and keep everyone aligned.", style: { fontSize: 15 }, box: { x: 50, y: 300, width: 300, height: 48 } }),
      design("gone", { type: "TEXT", text: "Limited offer", style: { fontSize: 24 }, box: { x: 50, y: 900, width: 200, height: 30 } }),
    ];
    const l = [dom("x", { text: "Share dashboards with your team.", style: { fontSize: 15 }, box: { x: 50, y: 300, width: 220, height: 24 } })];
    const gaps = run(d, l);
    expect(gaps.find((g) => g.property === "text content")?.actual).toContain("Share dashboards");
    const missing = gaps.find((g) => g.category === "missing");
    expect(missing?.severity).toBe("high");
  });
});
