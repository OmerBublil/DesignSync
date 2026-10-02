// Pairs design nodes (Figma) with DOM elements of the live site.
// Text layers are matched primarily by content; shapes and images by
// geometry (IoU), size and fill color. Assignment is greedy one-to-one.
import { colorDistance } from "./color";
import type { Box, DesignNode, DomNode, Match } from "./types";

export function normText(s?: string): string {
  return (s ?? "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = s.replace(/\s+/g, " ");
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** Sørensen–Dice similarity on character bigrams (0..1). */
export function textSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b);
  let inter = 0, total = 0;
  A.forEach((v) => (total += v));
  B.forEach((v) => (total += v));
  A.forEach((v, k) => (inter += Math.min(v, B.get(k) ?? 0)));
  return (2 * inter) / total;
}

export function iou(a: Box, b: Box): number {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width), y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

const center = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const dist = (a: Box, b: Box) => {
  const ca = center(a), cb = center(b);
  return Math.hypot(ca.x - cb.x, ca.y - cb.y);
};

export const domTextBox = (d: DomNode) => d.textBox ?? d.box;

interface Candidate { designId: string; domId: string; score: number; method: Match["method"] }

export function matchNodes(design: DesignNode[], dom: DomNode[]): Match[] {
  const candidates: Candidate[] = [];
  const domText = dom.filter((d) => d.text);
  const domTextNorm = new Map(domText.map((d) => [d.id, normText(d.text)]));

  // 1) Text layers: content similarity + proximity.
  for (const dn of design) {
    if (!dn.meaningful || dn.type !== "TEXT" || !dn.text) continue;
    const t = normText(dn.text);
    for (const d of domText) {
      const sim = textSimilarity(t, domTextNorm.get(d.id)!);
      if (sim < 0.5) continue;
      const prox = Math.exp(-dist(dn.box, domTextBox(d)) / 400);
      candidates.push({ designId: dn.id, domId: d.id, score: 0.65 * sim + 0.35 * prox, method: "text" });
    }
  }

  // 2) Shapes / images / containers with a fill: geometry + fill similarity.
  for (const dn of design) {
    if (!dn.meaningful || dn.type === "TEXT") continue;
    for (const d of dom) {
      const overlap = iou(dn.box, d.box);
      if (overlap < 0.3) continue;
      const sizeSim =
        1 - Math.min(1, (Math.abs(dn.box.width - d.box.width) + Math.abs(dn.box.height - d.box.height)) /
          Math.max(1, dn.box.width + dn.box.height));
      let styleSim = 0.5;
      if (dn.style.backgroundColor) {
        const de = colorDistance(dn.style.backgroundColor, d.style.backgroundColor);
        styleSim = de === null ? 0 : Math.max(0, 1 - de / 30);
      }
      let score = 0.55 * overlap + 0.2 * sizeSim + 0.25 * styleSim;
      if (dn.type === "IMAGE" || dn.type === "VECTOR") score *= d.isImage ? 1.15 : 0.6;
      else if (d.isImage) score *= 0.7;
      if (score < 0.45) continue;
      candidates.push({ designId: dn.id, domId: d.id, score, method: "geometry" });
    }
  }

  // Greedy one-to-one assignment. A DOM element may be used once as a text
  // layer AND once as a shape (e.g. a button: its label + its background).
  candidates.sort((a, b) => b.score - a.score);
  const usedDesign = new Set<string>();
  const usedDom = { text: new Set<string>(), geometry: new Set<string>(), ai: new Set<string>() };
  const matches: Match[] = [];
  for (const c of candidates) {
    if (usedDesign.has(c.designId) || usedDom[c.method].has(c.domId)) continue;
    usedDesign.add(c.designId);
    usedDom[c.method].add(c.domId);
    matches.push({ ...c, score: Math.round(c.score * 1000) / 1000 });
  }
  return matches;
}
