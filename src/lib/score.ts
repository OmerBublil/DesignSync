// Deterministic design-fidelity score (0-100), shared by server and UI.
import type { Gap } from "./types";

export function fidelityScore(gaps: Pick<Gap, "status" | "severity">[], mismatchPercent: number): number {
  let penalty = mismatchPercent * 2;
  for (const g of gaps) {
    if (g.status !== "open") continue;
    penalty += g.severity === "high" ? 3 : g.severity === "medium" ? 1 : 0.25;
  }
  return Math.max(0, Math.min(100, Math.round(100 - penalty)));
}

export const scoreColor = (v: number) => (v >= 85 ? "#34d399" : v >= 65 ? "#fbbf24" : "#fb7185");
