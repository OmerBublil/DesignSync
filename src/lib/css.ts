// Client-safe helpers for change sets (no Node.js imports here).
import type { Breakpoint, Change } from "./types";

type CssChange = Pick<Change, "selector" | "property" | "value" | "media">;

function block(changes: CssChange[], indent = ""): string {
  const bySelector = new Map<string, Map<string, string>>();
  for (const c of changes) {
    if (!bySelector.has(c.selector)) bySelector.set(c.selector, new Map());
    bySelector.get(c.selector)!.set(c.property, c.value);
  }
  let css = "";
  bySelector.forEach((props, sel) => {
    css += `${indent}${sel} {\n`;
    props.forEach((v, p) => (css += `${indent}  ${p}: ${v} !important;\n`));
    css += `${indent}}\n`;
  });
  return css;
}

/** Turns a list of changes into a CSS stylesheet (used for export & live preview). */
export function changesToCss(changes: CssChange[]): string {
  const global = changes.filter((c) => !c.media);
  let css = block(global);
  const medias = [...new Set(changes.filter((c) => c.media).map((c) => c.media!))];
  for (const m of medias) css += `@media ${m} {\n${block(changes.filter((c) => c.media === m), "  ")}}\n`;
  return css;
}

const sameTarget = (a: Change, b: Change) =>
  a.selector === b.selector && a.property === b.property && (a.media ?? "") === (b.media ?? "");

/** Returns a new change list with `next` upserted (same selector+property+media replaced). */
export function upsert(list: Change[], next: Change[]): Change[] {
  const out = [...list];
  for (const c of next) {
    const i = out.findIndex((x) => sameTarget(x, c));
    if (i >= 0) out[i] = { ...c, previous: out[i].previous ?? c.previous };
    else out.push(c);
  }
  return out;
}

/** Media query that targets exactly one breakpoint (boundaries at the midpoints between widths). */
export function mediaFor(bp: Breakpoint, all: Breakpoint[]): string | undefined {
  if (all.length < 2) return undefined;
  const widths = [...all].sort((a, b) => a.width - b.width);
  const i = widths.findIndex((b) => b.id === bp.id);
  const lower = i > 0 ? Math.floor((widths[i - 1].width + bp.width) / 2) + 1 : undefined;
  const upper = i < widths.length - 1 ? Math.floor((bp.width + widths[i + 1].width) / 2) : undefined;
  const parts = [lower && `(min-width: ${lower}px)`, upper && `(max-width: ${upper}px)`].filter(Boolean);
  return parts.join(" and ");
}

export const uid = () => Math.random().toString(36).slice(2, 10);
