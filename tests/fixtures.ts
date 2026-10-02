import type { DesignNode, DomNode, StyleSnapshot } from "@/lib/types";

export function design(id: string, p: Partial<DesignNode> & { box: DesignNode["box"] }): DesignNode {
  return { id, name: id, type: "FRAME", style: {}, depth: 1, meaningful: true, ...p };
}

export function dom(id: string, p: Partial<DomNode> & { box: DomNode["box"]; style?: StyleSnapshot }): DomNode {
  return {
    id, selector: `#${id}`, tag: "div", classes: [], depth: 1, isImage: false,
    margin: { top: 0, right: 0, bottom: 0, left: 0 }, style: {}, ...p,
  };
}
