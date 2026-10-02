// Client-safe helpers for change sets (no Node.js imports here).
import type { Change } from "./types";

/** Turns a list of changes into a CSS stylesheet (used for export & live preview). */
export function changesToCss(changes: Pick<Change, "selector" | "property" | "value">[]): string {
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

/** Returns a new change list with `next` upserted (same selector+property replaced). */
export function upsert(list: Change[], next: Change[]): Change[] {
  const out = [...list];
  for (const c of next) {
    const i = out.findIndex((x) => x.selector === c.selector && x.property === c.property);
    if (i >= 0) out[i] = { ...c, previous: out[i].previous ?? c.previous };
    else out.push(c);
  }
  return out;
}

export const uid = () => Math.random().toString(36).slice(2, 10);
