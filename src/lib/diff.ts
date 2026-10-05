// Compares matched design/DOM pairs and produces a prioritised list of gaps,
// each with concrete CSS suggestions that would close it.
import { colorDistance, cssToHex } from "./color";
import { domTextBox } from "./match";
import { newId } from "./store";
import { sectionOffsets, type SectionPair } from "./sections";
import type { DesignNode, DomNode, Gap, Match, Severity } from "./types";

const TOL = { pos: 2, size: 2, font: 0.5, lh: 1, ls: 0.25, radius: 1, pad: 2, color: 3 };
const r1 = (n: number) => Math.round(n * 10) / 10;
const px = (n: number) => `${r1(n)}px`;

const sevBy = (v: number, high: number, medium: number): Severity =>
  v >= high ? "high" : v >= medium ? "medium" : "low";

export const severityRank: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

function firstFamily(f?: string) {
  return (f ?? "").split(",")[0].replace(/["']/g, "").trim().toLowerCase();
}

const isInside = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;
const overlapsY = (a: { y: number; height: number }, b: typeof a) =>
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > Math.min(a.height, b.height) * 0.3;

function labelFor(dn: DesignNode): string {
  if (dn.text) return dn.text.length > 40 ? dn.text.slice(0, 40) + "…" : dn.text;
  return dn.name;
}

/**
 * Centres of the first and last line of a text block. Figma boxes span whole
 * line boxes (line-height), the live text box spans glyph areas, so compare
 * line centres. Used when copy may differ and wrap to another number of lines.
 */
function lineCenters(dn: DesignNode, d: DomNode) {
  const live = domTextBox(d);
  const lhD = dn.style.lineHeight || (dn.style.fontSize ?? 16) * 1.2;
  const fsL = d.style.fontSize ?? 16;
  const lhL = d.style.lineHeight || fsL * 1.2;
  const lines = Math.max(1, Math.round((live.height - fsL * 1.2) / lhL) + 1);
  const glyph = Math.max(1, live.height - (lines - 1) * lhL);
  return {
    design: { first: dn.box.y + lhD / 2, last: dn.box.y + dn.box.height - lhD / 2 },
    live: { first: live.y + glyph / 2, last: live.y + live.height - glyph / 2 },
  };
}

/** Offset between design and live position for a matched pair (design - live). */
function positionDelta(dn: DesignNode, d: DomNode, ignoreContent = false) {
  if (dn.type === "TEXT" && ignoreContent) {
    const live = domTextBox(d);
    const align = dn.style.textAlign ?? "left";
    let dx: number;
    if (align === "center") dx = dn.box.x + dn.box.width / 2 - (live.x + live.width / 2);
    else if (align === "right") dx = dn.box.x + dn.box.width - (live.x + live.width);
    else dx = dn.box.x - live.x;
    const c = lineCenters(dn, d);
    return { dx, dy: c.design.first - c.live.first };
  }
  if (dn.type === "TEXT") {
    const live = domTextBox(d);
    const align = dn.style.textAlign ?? "left";
    let dx: number;
    if (align === "center") dx = dn.box.x + dn.box.width / 2 - (live.x + live.width / 2);
    else if (align === "right") dx = dn.box.x + dn.box.width - (live.x + live.width);
    else dx = dn.box.x - live.x;
    const dy = dn.box.y + dn.box.height / 2 - (live.y + live.height / 2);
    return { dx, dy };
  }
  return { dx: dn.box.x - d.box.x, dy: dn.box.y - d.box.y };
}

export interface GapOptions {
  /** Copy may differ from the design (CMS content): see Project.ignoreContent. */
  ignoreContent?: boolean;
  /**
   * Design sections paired with the live page (lib/sections.ts). Positions are
   * then measured from each section's own top, and each section's height
   * difference is reported once instead of shifting everything below it.
   */
  sections?: SectionPair[];
}

export function computeGaps(design: DesignNode[], dom: DomNode[], matches: Match[], opts: GapOptions = {}): Gap[] {
  const ignoreContent = !!opts.ignoreContent;
  const designById = new Map(design.map((n) => [n.id, n]));
  const domById = new Map(dom.map((n) => [n.id, n]));
  const matchByDesign = new Map(matches.map((m) => [m.designId, m]));
  const sectionShift = opts.sections ? sectionOffsets(design, opts.sections) : new Map<string, number>();
  const sectionOf = new Map<string, number>();
  if (opts.sections) {
    const memberOf = new Map<string, number>();
    opts.sections.forEach((s) => s.members.forEach((m) => memberOf.set(m, s.index)));
    for (const n of design) {
      let cur: DesignNode | undefined = n;
      while (cur && !memberOf.has(cur.id)) cur = cur.parentId ? designById.get(cur.parentId) : undefined;
      if (cur) sectionOf.set(n.id, memberOf.get(cur.id)!);
    }
  }
  const gaps: Gap[] = [];

  // ---- Flow-aware position analysis ----
  // A raw offset is often just a consequence of something else (a taller
  // element above, a parent's padding). We explain each offset by its
  // nearest matched ancestor and its preceding siblings, and only report
  // the residual, so the developer sees the root cause instead of 30 echoes.
  const offsets = new Map<string, { dx: number; dy: number }>();
  const drift = new Map<string, { right: number; bottom: number }>();
  for (const m of matches) {
    const dn = designById.get(m.designId), d = domById.get(m.domId);
    if (!dn || !d) continue;
    const o = positionDelta(dn, d, ignoreContent);
    offsets.set(dn.id, o);
    // With content allowed to differ, what follows a text block moves with its
    // last line (longer copy wraps further) — that push isn't a layout gap.
    const textBottom = () => {
      if (!ignoreContent) return o.dy;
      const c = lineCenters(dn, d);
      return c.design.last - c.live.last;
    };
    drift.set(
      dn.id,
      dn.type === "TEXT"
        ? { right: o.dx, bottom: textBottom() }
        : { right: dn.box.x + dn.box.width - (d.box.x + d.box.width), bottom: dn.box.y + dn.box.height - (d.box.y + d.box.height) }
    );
  }
  const matchedAncestor = (dn: DesignNode): DesignNode | undefined => {
    let p = dn.parentId ? designById.get(dn.parentId) : undefined;
    while (p && !offsets.has(p.id)) p = p.parentId ? designById.get(p.parentId) : undefined;
    return p;
  };
  const ancestorOf = new Map<string, string>();
  for (const id of offsets.keys()) ancestorOf.set(id, matchedAncestor(designById.get(id)!)?.id ?? "root");

  const residualOffset = (dn: DesignNode) => {
    const own = offsets.get(dn.id)!;
    const anc = ancestorOf.get(dn.id)!;
    const ancNode = designById.get(anc);
    // Top-level elements are measured from their section's top, not the page's:
    // a taller section above must not show up as an offset of everything below.
    const ancOff = offsets.get(anc) ?? { dx: 0, dy: anc === "root" ? -(sectionShift.get(dn.id) ?? 0) : 0 };
    const ancDom = ancNode ? domById.get(matchByDesign.get(anc)!.domId) : undefined;
    const padDiff = (side: "paddingTop" | "paddingLeft") =>
      ancNode?.style[side] !== undefined && ancDom ? (ancNode.style[side] ?? 0) - (ancDom.style[side] ?? 0) : 0;
    const siblings = [...offsets.keys()]
      .filter((id) => id !== dn.id && ancestorOf.get(id) === anc)
      .filter((id) => anc !== "root" || !sectionOf.size || sectionOf.get(id) === sectionOf.get(dn.id))
      .map((id) => designById.get(id)!)
      // ignore my own descendants / ancestors-in-chain
      .filter((n) => !isInside(n.box, dn.box) && !isInside(dn.box, n.box));
    // Closest element above me (vertical flow)
    const above = siblings
      .filter((n) => n.box.y + n.box.height <= dn.box.y + 2)
      .sort((a, b) => b.box.y + b.box.height - (a.box.y + a.box.height))[0];
    // Closest element to my left in the same row (horizontal flow)
    const left = siblings
      .filter((n) => n.box.x + n.box.width <= dn.box.x + 2 && overlapsY(n.box, dn.box))
      .sort((a, b) => b.box.x + b.box.width - (a.box.x + a.box.width))[0];
    const centered = dn.type === "TEXT" && dn.style.textAlign === "center";
    const gapDiff = ancNode?.style.gap !== undefined && ancDom ? (ancNode.style.gap ?? 0) - (ancDom.style.gap ?? 0) : 0;
    const dy = above
      ? own.dy - drift.get(above.id)!.bottom - gapDiff
      : own.dy - ancOff.dy - padDiff("paddingTop");
    const dx = left
      ? own.dx - drift.get(left.id)!.right - gapDiff
      : own.dx - ancOff.dx - (centered ? 0 : padDiff("paddingLeft"));
    return { dx, dy };
  };

  for (const m of matches) {
    const dn = designById.get(m.designId);
    const d = domById.get(m.domId);
    if (!dn || !d) continue;
    const base = {
      designNodeId: dn.id,
      designNodeName: dn.name,
      domNodeId: d.id,
      selector: d.selector,
      label: labelFor(dn),
      source: "engine" as const,
      status: "open" as const,
    };
    const push = (g: Omit<Gap, keyof typeof base | "id">) => gaps.push({ id: newId(8), ...base, ...g });

    // ---- Position (relative to the parent's own shift) ----
    // A section that couldn't be located on the live page has no frame of
    // reference: its own section gap says so; don't guess offsets inside it.
    const unplaced = sectionOf.has(dn.id) && !sectionShift.has(dn.id);
    const { dx, dy } = unplaced ? { dx: 0, dy: 0 } : residualOffset(dn);
    if (Math.abs(dx) > TOL.pos || Math.abs(dy) > TOL.pos) {
      const mag = Math.max(Math.abs(dx), Math.abs(dy));
      push({
        category: "position",
        property: "position",
        expected: `offset ${px(dx)}, ${px(dy)}`,
        actual: "current position",
        delta: r1(mag),
        severity: sevBy(mag, 16, 6),
        suggestions: [{ property: "translate", value: `${px(dx)} ${px(dy)}` }],
      });
    }

    // ---- Size (non-text) ----
    if (dn.type !== "TEXT") {
      const dw = dn.box.width - d.box.width, dh = dn.box.height - d.box.height;
      if (Math.abs(dw) > TOL.size) {
        push({
          category: "size", property: "width", expected: px(dn.box.width), actual: px(d.box.width),
          delta: r1(dw), severity: sevBy(Math.abs(dw) / Math.max(dn.box.width, 1), 0.1, 0.04),
          suggestions: [{ property: "width", value: px(dn.box.width) }],
        });
      }
      if (Math.abs(dh) > TOL.size) {
        push({
          category: "size", property: "height", expected: px(dn.box.height), actual: px(d.box.height),
          delta: r1(dh), severity: sevBy(Math.abs(dh) / Math.max(dn.box.height, 1), 0.1, 0.04),
          suggestions: [{ property: "height", value: px(dn.box.height) }],
        });
      }
    }

    // ---- Typography ----
    if (dn.type === "TEXT") {
      const s = dn.style, l = d.style;
      if (s.fontFamily && firstFamily(s.fontFamily) !== firstFamily(l.fontFamily)) {
        push({
          category: "typography", property: "font-family", expected: s.fontFamily, actual: firstFamily(l.fontFamily) || "?",
          severity: "high",
          suggestions: [{ property: "font-family", value: `"${s.fontFamily}", ${l.fontFamily ?? "sans-serif"}` }],
        });
      }
      if (s.fontSize && l.fontSize && Math.abs(s.fontSize - l.fontSize) > TOL.font) {
        const v = Math.abs(s.fontSize - l.fontSize);
        push({
          category: "typography", property: "font-size", expected: px(s.fontSize), actual: px(l.fontSize),
          delta: r1(s.fontSize - l.fontSize), severity: sevBy(v, 4, 2),
          suggestions: [{ property: "font-size", value: px(s.fontSize) }],
        });
      }
      if (s.fontWeight && l.fontWeight && s.fontWeight !== l.fontWeight) {
        const v = Math.abs(s.fontWeight - l.fontWeight);
        push({
          category: "typography", property: "font-weight", expected: String(s.fontWeight), actual: String(l.fontWeight),
          delta: s.fontWeight - l.fontWeight, severity: v >= 200 ? "high" : "medium",
          suggestions: [{ property: "font-weight", value: String(s.fontWeight) }],
        });
      }
      if (s.lineHeight && l.lineHeight && Math.abs(s.lineHeight - l.lineHeight) > TOL.lh) {
        const v = Math.abs(s.lineHeight - l.lineHeight);
        push({
          category: "typography", property: "line-height", expected: px(s.lineHeight), actual: px(l.lineHeight),
          delta: r1(s.lineHeight - l.lineHeight), severity: sevBy(v, 8, 3),
          suggestions: [{ property: "line-height", value: px(s.lineHeight) }],
        });
      }
      if (s.letterSpacing !== undefined && l.letterSpacing !== undefined && Math.abs(s.letterSpacing - l.letterSpacing) > TOL.ls) {
        push({
          category: "typography", property: "letter-spacing", expected: px(s.letterSpacing), actual: px(l.letterSpacing),
          delta: r1(s.letterSpacing - l.letterSpacing), severity: "low",
          suggestions: [{ property: "letter-spacing", value: px(s.letterSpacing) }],
        });
      }
      const de = colorDistance(s.color, l.color);
      if (de !== null && de > TOL.color) {
        push({
          category: "color", property: "color", expected: cssToHex(s.color), actual: cssToHex(l.color),
          delta: r1(de), severity: sevBy(de, 15, 6),
          suggestions: [{ property: "color", value: cssToHex(s.color) }],
        });
      }
    } else {
      // ---- Fill / border / radius / spacing for shapes and containers ----
      const s = dn.style, l = d.style;
      if (s.backgroundColor) {
        const de = colorDistance(s.backgroundColor, l.backgroundColor);
        if (de !== null && de > TOL.color) {
          push({
            category: "color", property: "background-color", expected: cssToHex(s.backgroundColor),
            actual: cssToHex(l.backgroundColor), delta: r1(de), severity: sevBy(de, 15, 6),
            suggestions: [{ property: "background-color", value: cssToHex(s.backgroundColor) }],
          });
        }
      }
      if (s.borderColor && s.borderWidth) {
        const de = colorDistance(s.borderColor, l.borderColor);
        if (!l.borderWidth || (de !== null && de > TOL.color) || Math.abs((l.borderWidth ?? 0) - s.borderWidth) > 0.5) {
          push({
            category: "color", property: "border", expected: `${px(s.borderWidth)} ${cssToHex(s.borderColor)}`,
            actual: l.borderWidth ? `${px(l.borderWidth)} ${cssToHex(l.borderColor)}` : "none",
            severity: "medium",
            suggestions: [{ property: "border", value: `${px(s.borderWidth)} solid ${cssToHex(s.borderColor)}` }],
          });
        }
      }
      if (s.borderRadius !== undefined && Math.abs(s.borderRadius - (l.borderRadius ?? 0)) > TOL.radius) {
        const v = Math.abs(s.borderRadius - (l.borderRadius ?? 0));
        push({
          category: "radius", property: "border-radius", expected: px(s.borderRadius), actual: px(l.borderRadius ?? 0),
          delta: r1(s.borderRadius - (l.borderRadius ?? 0)), severity: sevBy(v, 8, 3),
          suggestions: [{ property: "border-radius", value: px(s.borderRadius) }],
        });
      }
      // Padding: one gap per element (all differing sides together).
      const sides = ["Top", "Right", "Bottom", "Left"] as const;
      const diffSides = sides.filter((side) => {
        const ev = s[`padding${side}`], lv = l[`padding${side}`];
        return ev !== undefined && lv !== undefined && Math.abs(ev - lv) > TOL.pad;
      });
      if (diffSides.length) {
        const all = (o: typeof s) => sides.map((side) => px(o[`padding${side}`] ?? 0)).join(" ");
        const worst = Math.max(...diffSides.map((side) => Math.abs((s[`padding${side}`] ?? 0) - (l[`padding${side}`] ?? 0))));
        push({
          category: "spacing", property: diffSides.length === 4 ? "padding" : `padding-${diffSides.map((x) => x.toLowerCase()).join("/")}`,
          expected: all(s), actual: all(l), delta: r1(worst), severity: sevBy(worst, 12, 4),
          suggestions: diffSides.map((side) => ({ property: `padding-${side.toLowerCase()}`, value: px(s[`padding${side}`] ?? 0) })),
        });
      }
      if (s.gap !== undefined && l.gap !== undefined && Math.abs(s.gap - l.gap) > TOL.pad) {
        push({
          category: "spacing", property: "gap", expected: px(s.gap), actual: px(l.gap), delta: r1(s.gap - l.gap),
          severity: sevBy(Math.abs(s.gap - l.gap), 12, 4), suggestions: [{ property: "gap", value: px(s.gap) }],
        });
      }
    }
  }

  // ---- Section heights: one gap per section instead of a cascade of offsets ----
  for (const s of opts.sections ?? []) {
    if (!s.live) {
      gaps.push({
        id: newId(8), category: "missing", property: "section", expected: s.name, actual: "not located",
        severity: "medium", designNodeId: s.members[0], designNodeName: s.name, label: `Section: ${s.name}`,
        suggestions: [], source: "engine", status: "open",
        explanation: "None of this section's content could be matched on the live page (it may be missing, or show only " +
          "an image). Its height can't be compared; check it in Before / after.",
      });
      continue;
    }
    const dh = s.design.bottom - s.design.top, lh = s.live.bottom - s.live.top;
    const diff = lh - dh;
    if (Math.abs(diff) <= 8) continue;
    gaps.push({
      id: newId(8), category: "size", property: "section height", expected: px(dh), actual: px(lh), delta: r1(Math.abs(diff)),
      severity: sevBy(Math.abs(diff), 40, 12), designNodeId: s.members[0], designNodeName: s.name,
      domNodeId: s.domNodeId, selector: s.selector, label: `Section: ${s.name}`, suggestions: [],
      explanation: `This section is ${Math.abs(Math.round(diff))}px ${diff < 0 ? "shorter" : "taller"} than the design. ` +
        "Fix it from its content (spacing, image or card sizes), not with an offset — sections below are compared from their own top.",
      source: "engine", status: "open",
    });
  }

  // ---- Missing elements: meaningful design layers with no live counterpart ----
  for (const dn of design) {
    if (!dn.meaningful || matchByDesign.has(dn.id)) continue;
    if (dn.type === "TEXT") {
      // Is there unmatched live text in the same spot? Then the copy changed.
      const usedDom = new Set(matches.filter((m) => m.method === "text" || m.method === "slot").map((m) => m.domId));
      const near = dom
        .filter((d) => d.text && !usedDom.has(d.id))
        .map((d) => ({ d, dist: Math.hypot(dn.box.x - domTextBox(d).x, dn.box.y - domTextBox(d).y) }))
        .filter((x) => x.dist < 120 && Math.abs((x.d.style.fontSize ?? 0) - (dn.style.fontSize ?? 0)) <= 4)
        .sort((a, b) => a.dist - b.dist)[0];
      if (near && ignoreContent) continue; // different copy in the same spot: content, not design
      if (near) {
        gaps.push({
          id: newId(8), category: "other", property: "text content", expected: `"${dn.text}"`,
          actual: `"${near.d.text}"`, severity: "medium", designNodeId: dn.id, designNodeName: dn.name,
          domNodeId: near.d.id, selector: near.d.selector, label: labelFor(dn), suggestions: [],
          explanation: "The copy differs from the design.", source: "engine", status: "open",
        });
        continue;
      }
      gaps.push({
        id: newId(8), category: "missing", property: "text", expected: `"${labelFor(dn)}"`, actual: "not found",
        severity: (dn.style.fontSize ?? 0) >= 20 ? "high" : "medium", designNodeId: dn.id, designNodeName: dn.name,
        label: labelFor(dn), suggestions: [], source: "engine", status: "open",
      });
    } else if (dn.type === "IMAGE" && dn.box.width * dn.box.height > 2500) {
      gaps.push({
        id: newId(8), category: "missing", property: "image", expected: dn.name, actual: "not found",
        severity: "low", designNodeId: dn.id, designNodeName: dn.name, label: dn.name, suggestions: [],
        source: "engine", status: "open",
      });
    }
  }

  return gaps.sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || (b.delta ?? 0) - (a.delta ?? 0));
}

export { changesToCss } from "./css";
