// Responsive breakpoints helpers (client + server safe).
import type { Breakpoint, Project } from "./types";

export const PRESET_BREAKPOINTS: Breakpoint[] = [
  { id: "desktop", name: "Desktop", width: 1440 },
  { id: "tablet", name: "Tablet", width: 834 },
  { id: "mobile", name: "Mobile", width: 390 },
];

export function getBreakpoints(project: Pick<Project, "breakpoints" | "viewport">): Breakpoint[] {
  if (project.breakpoints?.length) return project.breakpoints;
  return [{ id: "desktop", name: "Desktop", width: project.viewport?.width ?? 1440 }];
}

export function findBreakpoint(project: Pick<Project, "breakpoints" | "viewport">, id?: string | null): Breakpoint {
  const all = getBreakpoints(project);
  return all.find((b) => b.id === id) ?? all[0];
}

/** Asset file name for a breakpoint (desktop keeps the legacy names). */
export function assetName(breakpointId: string, base: "figma.json" | "design.png"): string {
  if (breakpointId === "desktop") return base;
  const [stem, ext] = base.split(".");
  return `${stem}-${breakpointId}.${ext}`;
}
