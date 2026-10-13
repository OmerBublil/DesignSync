// Design autopilot: when a new version of the Figma file is saved, refresh the
// design for every breakpoint, fix the gaps (Claude + engine), verify, and open
// a pull request. Runs are triggered by polling the version history
// (lib/autopilot-poller.ts), by a Figma webhook (/api/webhooks/figma) or by hand.
import { autofix } from "./autofix";
import { getBreakpoints } from "./breakpoints";
import { config } from "./config";
import { latestFigmaVersion } from "./figma";
import { describeSync } from "./comment-summary";
import { syncFigmaComments } from "./figma-comments";
import { createDesignFixPr } from "./github";
import { runScan } from "./scan";
import { getProject, getScan, newId, saveAutopilotRun, updateProject } from "./store";
import type { AutopilotRun, AutopilotSettings, Change, CommentSyncResult, FigmaVersion, Project } from "./types";

export const DEFAULT_AUTOPILOT: AutopilotSettings = { enabled: false, namedOnly: true, openPr: true, postComments: true, intervalSec: 60 };

// Survives dev-server module reloads, so a reload can't start a second run.
const g = globalThis as unknown as { __dsAutopilotRunning?: Set<string> };
const running = (g.__dsAutopilotRunning ??= new Set<string>());
export const isAutopilotRunning = (projectId: string) => running.has(projectId);

const now = () => new Date().toISOString();
/** Baseline of a file with no matching version yet: the first one to appear is new. */
const NO_VERSION = "none";

/** Why autopilot can't run for a project, or null when it can. */
export function autopilotBlocker(project: Project): string | null {
  if (project.designSource !== "figma" || !project.figma) return "Autopilot needs a project linked to a Figma file (not an uploaded export).";
  if (!config.figmaToken()) return "Figma is not configured. Add FIGMA_TOKEN to .env.local and restart the dev server.";
  return null;
}

export async function patchAutopilot(projectId: string, patch: Partial<AutopilotSettings>) {
  return updateProject(projectId, (p) => {
    p.autopilot = { ...DEFAULT_AUTOPILOT, ...p.autopilot, ...patch };
  });
}

/** Records the file's current version as handled, so enabling autopilot doesn't fire a run by itself. */
export async function recordBaseline(project: Project) {
  const settings = { ...DEFAULT_AUTOPILOT, ...project.autopilot };
  const version = await latestFigmaVersion(project.figma!.fileKey, settings.namedOnly);
  return patchAutopilot(project.id, { lastVersionId: version?.id ?? NO_VERSION, lastCheckedAt: now(), lastError: undefined });
}

/**
 * Checks the Figma file for a version newer than the last one handled and
 * starts a run when there is one. `known` is the version a webhook announced.
 */
export async function checkForDesignUpdate(projectId: string, trigger: "poll" | "webhook" = "poll", known?: FigmaVersion) {
  const project = await getProject(projectId);
  const settings = project?.autopilot;
  if (!project || !settings?.enabled || autopilotBlocker(project) || running.has(projectId)) return null;
  let version = known ?? null;
  try {
    version ??= await latestFigmaVersion(project.figma!.fileKey, settings.namedOnly);
  } catch (e) {
    await patchAutopilot(projectId, { lastCheckedAt: now(), lastError: (e as Error).message });
    return null;
  }
  const isNew = !!version && version.id !== settings.lastVersionId;
  await patchAutopilot(projectId, { lastCheckedAt: now(), lastError: undefined, lastVersionId: version?.id ?? settings.lastVersionId ?? NO_VERSION });
  // Without a baseline the poller can't tell new from old; a webhook always means new.
  if (!isNew || (trigger === "poll" && !settings.lastVersionId)) return null;
  return startAutopilot(projectId, trigger, version!);
}

/** Starts a run in the background and returns it right away. */
export async function startAutopilot(projectId: string, trigger: AutopilotRun["trigger"], version?: FigmaVersion) {
  if (running.has(projectId)) throw new Error("Autopilot is already running for this project.");
  running.add(projectId);
  const run: AutopilotRun = {
    id: newId(10), projectId, trigger, version, status: "running", startedAt: now(), log: [], results: [], changesAdded: 0,
  };
  try {
    await saveAutopilotRun(run);
  } catch (e) {
    running.delete(projectId);
    throw e;
  }
  void execute(run).finally(() => running.delete(projectId));
  return run;
}

const target = (c: Change) => `${c.selector}|${c.property}|${c.media ?? ""}`;

async function execute(run: AutopilotRun) {
  // Saves are chained so log lines land in order while the run keeps going.
  let saving = Promise.resolve();
  const persist = () => (saving = saving.then(() => saveAutopilotRun(run)).catch((e) => console.error("[autopilot]", e)));
  const log = (message: string) => {
    run.log.push({ at: now(), message });
    console.log(`[autopilot] ${message}`);
    return persist();
  };

  try {
    let project = await getProject(run.projectId);
    if (!project) throw new Error("Project not found");
    const blocker = autopilotBlocker(project);
    if (blocker) throw new Error(blocker);
    const v = run.version;
    await log(v ? `New Figma version ${versionName(v)} — updating the site to match.` : "Manual run — re-checking every breakpoint against Figma.");

    const before = new Map(project.changes.map((c) => [target(c), c.value]));
    let prScanId: string | undefined;
    for (const bp of getBreakpoints(project)) {
      if (bp.id !== "desktop" && !bp.figmaNodeId) {
        await log(`${bp.name}: no Figma frame linked — skipped.`);
        continue;
      }
      await log(`${bp.name}: fetching the new design and scanning the live site…`);
      project = (await getProject(run.projectId))!;
      await runScan({ project, breakpointId: bp.id, withChanges: true, refreshDesign: true });
      await autofix(run.projectId, bp.id, (e) => {
        if (e.type === "phase" && e.phase !== "baseline") void log(`${bp.name}: ${e.message}`);
        if (e.type === "baseline") void log(`${bp.name}: score ${e.score} with ${e.open} open gap(s).`);
        if (e.type === "applied" && e.count) void log(`${bp.name}: ${e.count} change(s) from ${e.source === "ai" ? "Claude" : "the engine"}.`);
        if (e.type === "done") {
          run.results.push({ breakpointId: bp.id, name: bp.name, before: e.before.score, after: e.after.score, open: e.after.open, scanId: e.scan.id });
          prScanId ??= e.scan.id;
          void log(`${bp.name}: ${e.before.score} → ${e.after.score}.`);
        }
      });
    }

    project = (await getProject(run.projectId))!;
    run.changesAdded = project.changes.filter((c) => before.get(target(c)) !== c.value).length;
    const settings = { ...DEFAULT_AUTOPILOT, ...project.autopilot };
    if (!run.results.length) throw new Error("No breakpoint could be checked.");

    // What the fixes couldn't close goes back to the designer, on the Figma layers.
    if (settings.postComments) {
      try {
        const total: CommentSyncResult = { posted: 0, updated: 0, resolved: 0, unchanged: 0 };
        for (const r of run.results) {
          const scan = await getScan(r.scanId);
          if (!scan) continue;
          const res = await syncFigmaComments(scan);
          for (const k of Object.keys(total) as (keyof CommentSyncResult)[]) total[k] += res[k];
        }
        run.comments = total;
        await log(`Figma comments: ${describeSync(total)}.`);
      } catch (e) {
        await log(`Could not comment on Figma: ${(e as Error).message}`);
      }
    }
    if (!run.changesAdded) await log("The live site already matches — no new changes needed.");
    else if (!settings.openPr) await log(`${run.changesAdded} change(s) added to the change set (pull requests are off).`);
    else if (!project.repo) await log(`${run.changesAdded} change(s) added to the change set. Connect a GitHub repo to get a pull request.`);
    else if (!config.githubToken() || !config.anthropicKey()) {
      await log(`${run.changesAdded} change(s) added. A pull request needs GITHUB_TOKEN and ANTHROPIC_API_KEY.`);
    } else {
      await log("Opening a pull request…");
      const scan = prScanId ? await getScan(prScanId) : null;
      try {
        const pr = await createDesignFixPr(project, scan, (m) => void log(m), { context: prContext(run) });
        await updateProject(run.projectId, (p) => {
          p.pullRequests.unshift({ url: pr.url, number: pr.number, createdAt: now() });
        });
        run.pr = { url: pr.url, number: pr.number };
        await log(`Pull request #${pr.number} opened.`);
      } catch (e) {
        // The fixes are still in the change set; only the PR step failed.
        await log(`Could not open the pull request: ${(e as Error).message}`);
      }
    }
    run.status = "done";
  } catch (e) {
    run.status = "error";
    run.error = (e as Error).message;
    await log(`Stopped: ${run.error}`);
  } finally {
    run.finishedAt = now();
    await persist();
  }
}

export const versionName = (v: FigmaVersion) =>
  `${v.label ? `“${v.label}”` : `#${v.id}`}${v.user ? ` by ${v.user}` : ""}`;

/** PR body header: what triggered the run and what it achieved. */
function prContext(run: AutopilotRun) {
  const v = run.version;
  const why = v
    ? `Figma version **${v.label ?? v.id}**${v.user ? ` by @${v.user}` : ""} (${v.createdAt.slice(0, 16).replace("T", " ")} UTC)` +
      `${v.description ? `: _${v.description}_` : ""}`
    : "a manual autopilot run";
  const rows = run.results.map((r) => `| ${r.name} | ${r.before} | **${r.after}** | ${r.open} |`).join("\n");
  return `> 🤖 **Autopilot** — opened automatically after ${why}.

| Breakpoint | Score before | Score after | Open gaps |
|---|---|---|---|
${rows}`;
}
