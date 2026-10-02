// Compares matched design/DOM pairs and produces a prioritised list of gaps,
// each with concrete CSS suggestions that would close it.
import { colorDistance, cssToHex } from "./color";
import { domTextBox } from "./match";
import { newId } from "./store";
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

function labelFor(dn: DesignNode): string {
  if (dn.text) return dn.text.length > 40 ? dn.text.slice(0, 40) + "…" : dn.text;
  return dn.name;
}

/** Offset between design and live position for a matched pair (design - live). */
function positionDelta(dn: DesignNode, d: DomNode) {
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

export function computeGaps(design: DesignNode[], dom: DomNode[], matches: Match[]): Gap[] {
  const designById = new Map(design.map((n) => [n.id, n]));
  const domById = new Map(dom.map((n) => [n.id, n]));
  const matchByDesign = new Map(matches.map((m) => [m.designId, m]));
  const gaps: Gap[] = [];

  // Offsets per matched design node, used to suppress cascading position gaps:
  // if a parent is shifted by the same amount, only the parent gets a gap.
  const offsets = new Map<string, { dx: number; dy: number }>();
  for (const m of matches) {
    const dn = designById.get(m.designId), d = domById.get(m.domId);
    if (dn && d) offsets.set(dn.id, positionDelta(dn, d));
  }
  const inheritedOffset = (dn: DesignNode) => {
    let p = dn.parentId ? designById.get(dn.parentId) : undefined;
    while (p) {
      const o = offsets.get(p.id);
      if (o) return o;
      p = p.parentId ? designById.get(p.parentId) : undefined;
    }
    return { dx: 0, dy: 0 };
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
    const own = offsets.get(dn.id)!;
    const inh = inheritedOffset(dn);
    const dx = own.dx - inh.dx, dy = own.dy - inh.dy;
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
      const sides = ["Top", "Right", "Bottom", "Left"] as const;
      for (const side of sides) {
        const k = `padding${side}` as const;
        const ev = s[k], lv = l[k];
        if (ev === undefined || lv === undefined) continue;
        if (Math.abs(ev - lv) > TOL.pad) {
          const prop = `padding-${side.toLowerCase()}`;
          push({
            category: "spacing", property: prop, expected: px(ev), actual: px(lv), delta: r1(ev - lv),
            severity: sevBy(Math.abs(ev - lv), 12, 4), suggestions: [{ property: prop, value: px(ev) }],
          });
        }
      }
      if (s.gap !== undefined && l.gap !== undefined && Math.abs(s.gap - l.gap) > TOL.pad) {
        push({
          category: "spacing", property: "gap", expected: px(s.gap), actual: px(l.gap), delta: r1(s.gap - l.gap),
          severity: sevBy(Math.abs(s.gap - l.gap), 12, 4), suggestions: [{ property: "gap", value: px(s.gap) }],
        });
      }
    }
  }

  // ---- Missing elements: meaningful design layers with no live counterpart ----
  for (const dn of design) {
    if (!dn.meaningful || matchByDesign.has(dn.id)) continue;
    if (dn.type === "TEXT") {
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

/** Turns a list of changes into a CSS stylesheet (used for export & live preview). */
export function changesToCss(changes: { selector: string; property: string; value: string }[]): string {
  const bySelector = new Map<string, Map<string, string>>();
  for (const c of changes) {
    if (!bySelector.has(c.selector)) bySelector.set(c.selector, new Map());
    bySelector.get(c.selector)!.set(c.property, c.value);
  }
  let css = "";
  bySelector.forEach((props, sel) => {
    css += `${sel} {\n`;
    props.forEach((v, p) => (css += `  ${p}: ${v} !important;\n`));
    css += `}\n`;
  });
  return css;
}
