// Section alignment.
//
// When one section of the live page is taller or shorter than in the design,
// everything below it is shifted, and an element-by-element comparison turns
// one real difference into hundreds of "position" gaps. Here the page is cut
// into sections — the design frame's top-level blocks, paired with the live
// page elements that hold the same matched content — so that:
//   - each section's height difference is reported once, as its own gap;
//   - positions inside a section are measured from the section's top;
//   - the live screenshot can be re-stacked section by section onto the design
//     grid ("aligned"), so overlay, before/after and the pixel diff compare
//     like with like.
import { PNG } from "pngjs";
import type { DesignNode, DomNode, Match } from "./types";

export interface SectionPair {
  index: number;
  name: string;
  design: { top: number; bottom: number };
  /** Undefined when nothing in the section could be matched on the live page. */
  live?: { top: number; bottom: number };
  /** Selector of the main live element of the section (for fixes and gaps). */
  selector?: string;
  domNodeId?: string;
  /** Top-level design node ids that make up the section. */
  members: string[];
}

const bottom = (b: { y: number; height: number }) => b.y + b.height;

/** Top-level blocks of the frame, merged where they overlap vertically (a background image behind a hero). */
function designBands(design: DesignNode[]) {
  const root = design.find((n) => n.depth === 0);
  if (!root) return [];
  const top = design
    .filter((n) => n.parentId === root.id && n.box.height >= 16 && n.box.x + n.box.width > 0 && n.box.x < root.box.width)
    .sort((a, b) => a.box.y - b.box.y);
  const bands: { top: number; bottom: number; members: DesignNode[] }[] = [];
  for (const n of top) {
    const last = bands[bands.length - 1];
    if (last && n.box.y < last.bottom - 4) {
      last.members.push(n);
      last.bottom = Math.max(last.bottom, bottom(n.box));
    } else {
      bands.push({ top: n.box.y, bottom: bottom(n.box), members: [n] });
    }
  }
  return bands;
}

/** Map design node id → index of its section. */
function bandOfDesign(design: DesignNode[], bands: ReturnType<typeof designBands>) {
  const byId = new Map(design.map((n) => [n.id, n]));
  const topOf = new Map<string, number>();
  bands.forEach((b, i) => b.members.forEach((m) => topOf.set(m.id, i)));
  const out = new Map<string, number>();
  for (const n of design) {
    let cur: DesignNode | undefined = n;
    while (cur && !topOf.has(cur.id)) cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    if (cur) out.set(n.id, topOf.get(cur.id)!);
  }
  return out;
}

function sectionName(band: { members: DesignNode[] }, design: DesignNode[], bandOf: Map<string, number>, i: number) {
  const text = design
    .filter((n) => n.type === "TEXT" && n.text && bandOf.get(n.id) === i)
    .sort((a, b) => (b.style.fontSize ?? 0) - (a.style.fontSize ?? 0) || a.box.y - b.box.y)[0]?.text;
  const name = text ?? band.members.map((m) => m.name).join(" + ");
  return name.length > 40 ? `${name.slice(0, 40)}…` : name;
}

export function alignSections(design: DesignNode[], dom: DomNode[], matches: Match[]): SectionPair[] {
  const bands = designBands(design);
  if (!bands.length) return [];
  const bandOf = bandOfDesign(design, bands);
  const domById = new Map(dom.map((n) => [n.id, n]));

  // How much of each section's matched content sits under each live element.
  const under = new Map<string, Map<number, number>>();
  const matchedDom: { domId: string; band: number }[] = [];
  // Only content-anchored pairs (text / slot): geometry matches compare
  // absolute positions, which is exactly what a height difference breaks.
  for (const m of matches) {
    if (m.method !== "text" && m.method !== "slot") continue;
    const b = bandOf.get(m.designId);
    if (b === undefined || !domById.has(m.domId)) continue;
    matchedDom.push({ domId: m.domId, band: b });
    for (let cur: DomNode | undefined = domById.get(m.domId); cur; cur = cur.parentId ? domById.get(cur.parentId) : undefined) {
      if (!under.has(cur.id)) under.set(cur.id, new Map());
      const counts = under.get(cur.id)!;
      counts.set(b, (counts.get(b) ?? 0) + 1);
    }
  }

  const pairs: (SectionPair & { votes: number })[] = bands.map((band, i) => {
    // Climb from each matched element while the ancestor holds (almost) only
    // this section's content — a few stray matches from other sections are
    // tolerated; the element reached is the section's live container. The
    // container holding most of the section's matches wins.
    const votes = new Map<string, { el: DomNode; n: number }>();
    for (const { domId, band: b } of matchedDom) {
      if (b !== i) continue;
      let cur = domById.get(domId)!;
      for (;;) {
        const parent = cur.parentId ? domById.get(cur.parentId) : undefined;
        if (!parent || parent.tag === "body" || parent.tag === "html") break;
        const counts = under.get(parent.id);
        if (!counts) break;
        let total = 0;
        counts.forEach((n) => (total += n));
        const mine = counts.get(i) ?? 0;
        if (mine / total < 0.8 || total - mine > 3) break;
        cur = parent;
      }
      const v = votes.get(cur.id) ?? { el: cur, n: 0 };
      v.n++;
      votes.set(cur.id, v);
    }
    const ranked = [...votes.values()].filter((v) => v.el.box.height > 0)
      .sort((a, b) => b.n - a.n || b.el.box.height - a.el.box.height);
    const main = ranked[0];
    // Neighbouring containers of the same section (e.g. header + hero) join in
    // when they touch the main one; far-away ones are treated as stray matches.
    let live = main ? { top: main.el.box.y, bottom: bottom(main.el.box) } : undefined;
    if (live) {
      for (const v of ranked.slice(1)) {
        const b = v.el.box;
        if (v.n >= 2 && b.y <= live.bottom + 24 && bottom(b) >= live.top - 24) {
          live = { top: Math.min(live.top, b.y), bottom: Math.max(live.bottom, bottom(b)) };
        }
      }
    }
    return {
      index: i,
      name: sectionName(band, design, bandOf, i),
      design: { top: band.top, bottom: band.bottom },
      live,
      selector: main?.el.selector,
      domNodeId: main?.el.id,
      members: band.members.map((m) => m.id),
      votes: main?.n ?? 0,
    };
  });

  // Sections keep the design's order and don't share live space. Where two
  // pairings collide, the one backed by fewer matches is dropped.
  for (let changed = true; changed; ) {
    changed = false;
    const live = pairs.filter((p) => p.live);
    for (let k = 1; k < live.length; k++) {
      const a = live[k - 1], b = live[k];
      const overlap = Math.min(a.live!.bottom, b.live!.bottom) - Math.max(a.live!.top, b.live!.top);
      const backwards = b.live!.top < a.live!.top - 40;
      const shared = overlap > 0.5 * Math.min(a.live!.bottom - a.live!.top, b.live!.bottom - b.live!.top);
      if (backwards || shared) {
        (a.votes < b.votes ? a : b).live = undefined;
        changed = true;
        break;
      }
    }
  }
  // Close the seams: live content between two located sections belongs to the
  // one section left in between (e.g. a section that is only an image), or
  // else to the section above it; the first section starts at the page top.
  const located = pairs.filter((p) => p.live);
  if (located[0] && located[0].design.top <= 2) located[0].live!.top = Math.min(located[0].live!.top, 0);
  for (let k = 1; k < located.length; k++) {
    const a = located[k - 1], b = located[k];
    if (b.live!.top - a.live!.bottom <= 4) continue;
    const between = pairs.filter((p) => p.index > a.index && p.index < b.index);
    if (between.length === 1) between[0].live = { top: a.live!.bottom, bottom: b.live!.top };
    else if (between.length === 0) a.live!.bottom = b.live!.top;
  }
  return pairs.map((p) => ({ ...p, votes: undefined }) as SectionPair);
}

/** Vertical shift of each design node's section (live top − design top). */
export function sectionOffsets(design: DesignNode[], pairs: SectionPair[]): Map<string, number> {
  const memberBand = new Map<string, SectionPair>();
  pairs.forEach((p) => p.members.forEach((m) => memberBand.set(m, p)));
  const byId = new Map(design.map((n) => [n.id, n]));
  const out = new Map<string, number>();
  for (const n of design) {
    let cur: DesignNode | undefined = n;
    while (cur && !memberBand.has(cur.id)) cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    const p = cur ? memberBand.get(cur.id) : undefined;
    if (p?.live) out.set(n.id, p.live.top - p.design.top);
  }
  return out;
}

/**
 * Re-stacks the live screenshot section by section onto the design's grid:
 * each live section is pasted at its design section's top, cropped to the
 * design height. Sections the live page doesn't fill stay neutral grey, so a
 * shorter section shows as a band of grey instead of shifting everything below.
 */
export function alignedLivePng(sitePng: Buffer, size: { width: number; height: number }, pairs: SectionPair[]): Buffer {
  const src = PNG.sync.read(sitePng);
  const W = Math.round(size.width), H = Math.round(size.height);
  const out = new PNG({ width: W, height: H });
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = out.data[i + 1] = out.data[i + 2] = 232;
    out.data[i + 3] = 255;
  }
  for (const p of pairs) {
    if (!p.live) continue;
    const dy0 = Math.round(p.design.top), sy0 = Math.round(p.live.top);
    const h = Math.min(Math.round(p.design.bottom - p.design.top), Math.round(p.live.bottom - p.live.top), H - dy0, src.height - sy0);
    const w = Math.min(W, src.width);
    if (h <= 0 || sy0 < 0) continue;
    PNG.bitblt(src, out, 0, sy0, w, h, 0, dy0);
  }
  return PNG.sync.write(out);
}

/** Moves a live-page box onto the aligned (design) grid; null when it lies outside every paired section. */
export function liveBoxToDesign<T extends { y: number }>(box: T, pairs: SectionPair[]): T | null {
  const p = pairs.find((s) => s.live && box.y >= s.live.top - 1 && box.y < s.live.bottom);
  return p?.live ? { ...box, y: box.y - p.live.top + p.design.top } : null;
}

/** Compact per-section summary stored on the scan. */
export const sectionSummary = (pairs: SectionPair[]) =>
  pairs.map((p) => ({
    name: p.name,
    designTop: Math.round(p.design.top),
    designHeight: Math.round(p.design.bottom - p.design.top),
    liveTop: p.live ? Math.round(p.live.top) : null,
    liveHeight: p.live ? Math.round(p.live.bottom - p.live.top) : null,
    selector: p.selector,
  }));

/**
 * Design nodes moved onto the live page's section positions, for a second
 * matching pass: shapes and images are paired by overlap, which only works
 * once each section sits where its live counterpart is.
 */
export function shiftDesignToLive(design: DesignNode[], pairs: SectionPair[]): DesignNode[] {
  const shift = sectionOffsets(design, pairs);
  return design.map((n) => (shift.has(n.id) ? { ...n, box: { ...n.box, y: n.box.y + shift.get(n.id)! } } : n));
}
