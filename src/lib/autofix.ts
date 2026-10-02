// "Fix everything": Claude fixes root causes first, the engine's own CSS
// suggestions cover what is left, then a verification scan measures the result.
import { findBreakpoint, getBreakpoints } from "./breakpoints";
import { runAgent } from "./claude";
import { config } from "./config";
import { mediaFor, upsert, uid } from "./css";
import { runScan } from "./scan";
import { getProject, getScan, saveProject } from "./store";
import type { AutofixEvent } from "./autofix-types";
import type { Change, Scan } from "./types";

export type { AutofixEvent };

export async function autofix(projectId: string, breakpointId: string | undefined, emit: (e: AutofixEvent) => void) {
  let project = await getProject(projectId);
  if (!project) throw new Error("Project not found");
  const bp = findBreakpoint(project, breakpointId);
  // With several breakpoints, a fix measured at one width is scoped to that width.
  const media = mediaFor(bp, getBreakpoints(project));

  // 1. Baseline — the latest scan for this breakpoint (scan first if there is none).
  emit({ type: "phase", phase: "baseline", message: `Measuring ${bp.name}…` });
  const lastId = project.lastScanByBreakpoint?.[bp.id] ?? (bp.id === "desktop" ? project.lastScanId : undefined);
  let scan = lastId ? await getScan(lastId) : null;
  if (!scan) scan = await runScan({ project, breakpointId: bp.id, withChanges: true });
  const before = { score: scan.score, open: scan.gaps.filter((g) => g.status === "open").length, mismatch: scan.mismatchPercent };
  emit({ type: "baseline", score: before.score, open: before.open, scanId: scan.id });

  let changes = project.changes;

  // 2. Claude fixes root causes (tokens, shared classes, spacing) across the open gaps.
  if (config.anthropicKey()) {
    emit({ type: "phase", phase: "ai", message: "Claude is analysing the gaps and fixing root causes…" });
    const result = await runAgent(
      { project, scan },
      [],
      `Fix every open gap in this ${bp.name} scan. Work systematically: list the gaps, group the ones that share a cause ` +
        `(same color token, same component class, same spacing), inspect the elements, then apply the smallest set of CSS changes ` +
        `that closes them, linking each change to its gapIds. Skip changed copy/text content and missing elements — just mention them. ` +
        `Finish with a 2-3 bullet summary.`,
      undefined,
      {
        maxSteps: 16,
        onTool: (name, input) => {
          const detail = name === "apply_css" ? `${(input.changes as unknown[] | undefined)?.length ?? 0} change(s)`
            : name === "inspect_element" ? String(input.selector ?? input.text ?? "") : undefined;
          emit({ type: "tool", name, detail });
        },
      }
    );
    changes = upsert(changes, result.changes);
    for (const u of result.gapUpdates) {
      const g = scan.gaps.find((x) => x.id === u.gapId);
      if (g) g.status = u.status;
    }
    emit({ type: "applied", source: "ai", count: result.changes.length, reply: result.reply });
  }

  // 3. Engine suggestions for whatever is still open, then verify. A second round
  //    catches gaps that only become measurable after the first fixes (e.g. elements
  //    that now line up and get matched).
  let verified: Scan = scan;
  for (let round = 0; round < 2; round++) {
    emit({ type: "phase", phase: "rules", message: round === 0
      ? "Applying the engine's precise fixes for the remaining gaps…"
      : "Second pass on gaps revealed by the first fixes…" });
    const now = new Date().toISOString();
    const covered = (sel: string, prop: string) =>
      changes.some((c) => c.selector === sel && c.property === prop && (c.media ?? "") === (media ?? ""));
    const ruleChanges: Change[] = [];
    for (const g of verified.gaps) {
      if (g.status !== "open" || !g.selector) continue;
      for (const s of g.suggestions) {
        if (covered(g.selector, s.property)) continue;
        ruleChanges.push({ id: uid(), selector: g.selector, property: s.property, value: s.value, previous: g.actual,
          source: "gap", gapId: g.id, media, createdAt: now });
      }
    }
    if (round > 0 && !ruleChanges.length) break;
    changes = upsert(changes, ruleChanges);
    emit({ type: "applied", source: "rules", count: ruleChanges.length });

    project = (await getProject(projectId))!;
    project.changes = changes;
    await saveProject(project);

    // 4. Verify by re-scanning with every change applied.
    emit({ type: "phase", phase: "verify", message: "Re-scanning the page with the fixes applied…" });
    verified = await runScan({ project, breakpointId: bp.id, withChanges: true });
  }
  const after = { score: verified.score, open: verified.gaps.length, mismatch: verified.mismatchPercent };
  emit({ type: "done", before, after, scan: verified, changes });
}
