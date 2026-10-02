import { describe, expect, it } from "vitest";
import { extractRootFromJson, figmaToDesignNodes, parseFigmaUrl, type FigmaNode } from "@/lib/figma";

describe("Figma links", () => {
  it("parses design, file and proto links with node ids", () => {
    expect(parseFigmaUrl("https://www.figma.com/design/Q8aPEgGAXRrePkqMmRNslX/Untitled?node-id=1-2&t=x")).toMatchObject({
      fileKey: "Q8aPEgGAXRrePkqMmRNslX", nodeId: "1:2",
    });
    expect(parseFigmaUrl("https://figma.com/file/ABC123/Name")?.nodeId).toBe("");
    expect(parseFigmaUrl("https://example.com/design/ABC")).toBeNull();
  });
});

const frame: FigmaNode = {
  id: "1:1", name: "Desktop", type: "FRAME",
  absoluteBoundingBox: { x: 1000, y: 500, width: 1440, height: 900 },
  fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 } }],
  children: [
    {
      id: "1:2", name: "Card", type: "FRAME", layoutMode: "VERTICAL", paddingTop: 32, paddingLeft: 32, paddingRight: 32, paddingBottom: 32, itemSpacing: 16,
      cornerRadius: 16, absoluteBoundingBox: { x: 1064, y: 600, width: 400, height: 200 },
      fills: [{ type: "SOLID", color: { r: 0.97, g: 0.98, b: 0.99, a: 1 } }],
      children: [{
        id: "1:3", name: "Title", type: "TEXT", characters: "Smart  alerts",
        absoluteBoundingBox: { x: 1096, y: 632, width: 336, height: 28 },
        absoluteRenderBounds: { x: 1097, y: 636, width: 120, height: 20 },
        fills: [{ type: "SOLID", color: { r: 0.06, g: 0.09, b: 0.16, a: 1 } }],
        style: { fontFamily: "Inter", fontWeight: 700, fontSize: 20, lineHeightPx: 28, letterSpacing: 0, textAlignHorizontal: "LEFT" },
      }],
    },
    { id: "1:4", name: "Hidden", type: "TEXT", visible: false, characters: "x", absoluteBoundingBox: { x: 0, y: 0, width: 1, height: 1 } },
  ],
};

describe("figmaToDesignNodes", () => {
  const { nodes, width, height } = figmaToDesignNodes(extractRootFromJson({ nodes: { "1:1": { document: frame } } }));
  it("uses frame-relative coordinates and the frame size", () => {
    expect([width, height]).toEqual([1440, 900]);
    expect(nodes.find((n) => n.id === "1:2")!.box).toEqual({ x: 64, y: 100, width: 400, height: 200 });
  });
  it("reads auto-layout padding, radius and fills", () => {
    const card = nodes.find((n) => n.id === "1:2")!;
    expect(card.style).toMatchObject({ paddingTop: 32, gap: 16, borderRadius: 16 });
    expect(card.meaningful).toBe(true);
  });
  it("reads typography, tight text bounds and normalises whitespace", () => {
    const t = nodes.find((n) => n.id === "1:3")!;
    expect(t.text).toBe("Smart alerts");
    expect(t.style).toMatchObject({ fontSize: 20, fontWeight: 700, lineHeight: 28, color: "rgb(15, 23, 41)" });
    expect(t.box.x).toBe(97);
    expect(t.box.width).toBe(120);
  });
  it("skips hidden layers", () => {
    expect(nodes.find((n) => n.id === "1:4")).toBeUndefined();
  });
});
