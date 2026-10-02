// Types and helpers shared by the workbench panels.
import type { DesignNode, DomNode, Gap, Scan } from "@/lib/types";

export interface ElementInfo {
  selector: string;
  name: string;
  tag: string;
  text: string;
  rect: { x: number; y: number; width: number; height: number };
  styles: Record<string, string>;
}

export type View = "editor" | "compare" | "slider" | "diff";

/** Message posted to the editor running inside the iframe. */
export type FrameMessage =
  | { type: "setCss"; css: string }
  | { type: "select"; selector: string | null }
  | { type: "flash"; selector: string }
  | { type: "mode"; mode: "edit" | "browse" };

/** Groups identical gaps (same property & values) across many elements. */
export interface GapGroup {
  key: string;
  gaps: Gap[];
  head: Gap;
}

export function groupGaps(gaps: Gap[]): GapGroup[] {
  const map = new Map<string, Gap[]>();
  for (const g of gaps) {
    const key = g.category === "missing" || g.category === "position" ? g.id : `${g.property}|${g.expected}|${g.actual}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(g);
  }
  return [...map.entries()].map(([key, gaps]) => ({ key, gaps, head: gaps[0] }));
}

export function designForSelector(scan: Scan | null, selector: string | undefined): { dom?: DomNode; design?: DesignNode[] } {
  if (!scan || !selector) return {};
  const dom = scan.domNodes.find((d) => d.selector === selector);
  if (!dom) return {};
  const design = scan.matches
    .filter((m) => m.domId === dom.id)
    .map((m) => scan.designNodes.find((n) => n.id === m.designId))
    .filter((n): n is DesignNode => !!n);
  return { dom, design };
}

export const categoryLabel: Record<Gap["category"], string> = {
  position: "Position",
  size: "Size",
  color: "Color",
  typography: "Typography",
  spacing: "Spacing",
  radius: "Radius",
  missing: "Missing",
  other: "Other",
};

export const isColor = (v: string) => /^#([0-9a-f]{3,8})\b|^rgb/i.test(v.trim());
