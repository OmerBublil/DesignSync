"use client";
// Design autopilot: watch the Figma file and ship fixes when the design changes.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Bot, Check, ChevronDown, ExternalLink, GitPullRequest, MessageSquare, Play, X as XIcon } from "lucide-react";
import { api, type AutopilotState } from "@/lib/client";
import { describeSync } from "@/lib/comment-summary";
import { scoreColor } from "@/lib/score";
import type { AutopilotRun, AutopilotSettings } from "@/lib/types";
import { Button, cx, Spinner } from "../ui";
import { Modal } from "./Panels";

/**
 * Polls the autopilot state: quickly while a run is going (or the dialog is
 * open), slowly while it only waits for Figma. Calls onFinished when a run ends.
 */
export function useAutopilot(projectId: string, open: boolean, onFinished: (run: AutopilotRun) => void) {
  const [state, setState] = useState<AutopilotState | null>(null);
  const wasRunning = useRef(false);
  const finished = useRef(onFinished);
  useEffect(() => {
    finished.current = onFinished;
  });

  const fast = open || !!state?.running;
  const enabled = !!state?.settings.enabled;
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const s = await api.autopilot(projectId).catch(() => null);
      if (!alive || !s) return;
      if (wasRunning.current && !s.running && s.runs[0]) finished.current(s.runs[0]);
      wasRunning.current = s.running;
      setState(s);
    };
    load();
    if (!fast && !enabled) return () => { alive = false; };
    const t = setInterval(load, fast ? 2500 : 15000);
    return () => { alive = false; clearInterval(t); };
  }, [projectId, fast, enabled]);

  return { state, setState };
}

export function AutopilotButton({ state, onClick }: { state: AutopilotState | null; onClick: () => void }) {
  const on = !!state?.settings.enabled;
  return (
    <Button variant="ghost" size="sm" onClick={onClick}
      title={state?.running ? "Autopilot is updating the site" : on ? "Autopilot is watching the Figma file" : "Autopilot: ship fixes when the design changes"}>
      {state?.running ? <Spinner className="text-violet-300" /> : (
        <span className="relative grid place-items-center">
          <Bot className="size-3.5" />
          {on && <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-emerald-400 ds-pulse" />}
        </span>
      )}
      Autopilot
    </Button>
  );
}

const INTERVALS = [[30, "30 s"], [60, "1 min"], [300, "5 min"], [900, "15 min"]] as const;

export function AutopilotDialog({ projectId, state, setState, hasRepo, onClose }: {
  projectId: string; state: AutopilotState | null; setState: (s: AutopilotState) => void; hasRepo: boolean; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const settings = state?.settings;

  const save = async (patch: Partial<Pick<AutopilotSettings, "enabled" | "namedOnly" | "openPr" | "postComments" | "intervalSec">>) => {
    setBusy(true);
    setError("");
    try {
      setState(await api.setAutopilot(projectId, patch));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const runNow = async () => {
    setError("");
    try {
      await api.runAutopilot(projectId);
      setState(await api.autopilot(projectId));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Modal title="Design autopilot" onClose={onClose}>
      <div className="p-5 space-y-4 max-h-[75vh] overflow-auto scroll-thin">
        <p className="text-xs text-muted leading-relaxed">
          When a designer saves a new version in Figma, DesignSync re-imports every breakpoint, fixes the gaps
          (Claude, then the engine), verifies with a re-scan and opens a pull request.
        </p>

        {!state ? <div className="grid place-items-center py-6 text-muted"><Spinner /></div> : (
          <>
            {state.blocker && <Notice>{state.blocker}</Notice>}
            <div className="rounded-xl border border-line bg-bg divide-y divide-line">
              <Toggle label="Watch the Figma file" hint={watchHint(state)} checked={settings!.enabled}
                disabled={busy || !!state.blocker} onChange={(v) => save({ enabled: v })} />
              <Toggle label="Only named versions" hint="Ignore autosaves. Designers trigger a run with File → Save to version history."
                checked={settings!.namedOnly} disabled={busy} onChange={(v) => save({ namedOnly: v })} />
              <Toggle label="Open a pull request" hint={hasRepo ? "Fixes are shipped as a PR to the connected repo." : "Connect a repo with Open PR first; until then fixes stay in the change set."}
                checked={settings!.openPr} disabled={busy} onChange={(v) => save({ openPr: v })} />
              <Toggle label="Comment on Figma" hint="Gaps the fixes couldn't close are posted on their layers, and threads get a reply once they match."
                checked={settings!.postComments} disabled={busy} onChange={(v) => save({ postComments: v })} />
              <div className="flex items-center gap-3 px-3.5 py-2.5">
                <div className="flex-1 text-xs">Check every</div>
                <div className="flex rounded-lg border border-line p-0.5">
                  {INTERVALS.map(([s, label]) => (
                    <button key={s} disabled={busy} onClick={() => save({ intervalSec: s })}
                      className={cx("h-6 px-2 rounded-md text-[11px]", settings!.intervalSec === s ? "bg-panel-2 text-ink" : "text-muted hover:text-ink")}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {settings!.lastError && <Notice>{settings!.lastError}</Notice>}
            {state.running && (
              <div className="text-[11px] text-amber-200/90">Autopilot is changing this project. Edits you make now may be overwritten.</div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-[11px] uppercase tracking-wide text-muted">Runs</div>
                <Button size="sm" onClick={runNow} disabled={state.running || !!state.blocker}>
                  {state.running ? <Spinner /> : <Play className="size-3.5" />} Run now
                </Button>
              </div>
              {!state.runs.length && <div className="text-xs text-muted">No runs yet.</div>}
              {state.runs.map((r, i) => <RunCard key={r.id} run={r} defaultOpen={i === 0 && r.status === "running"} />)}
            </div>
          </>
        )}
        {error && <Notice>{error}</Notice>}
      </div>
    </Modal>
  );
}

function watchHint(state: AutopilotState) {
  const s = state.settings;
  if (!s.enabled) return "Off. Turn on to react to new Figma versions.";
  return s.lastCheckedAt ? `Last checked ${timeAgo(s.lastCheckedAt)}.` : "Checking…";
}

function RunCard({ run, defaultOpen }: { run: AutopilotRun; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [open, run.log.length]);
  const v = run.version;
  return (
    <div className="rounded-xl border border-line bg-bg">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left">
        {run.status === "running" ? <Spinner className="text-violet-300" />
          : run.status === "done" ? <Check className="size-3.5 text-emerald-300" /> : <XIcon className="size-3.5 text-rose-300" />}
        <div className="min-w-0 flex-1">
          <div className="text-xs truncate">
            {v ? <>Figma: <b className="font-medium">{v.label ?? `version ${v.id}`}</b>{v.user && <span className="text-muted"> · {v.user}</span>}</>
              : "Manual run"}
          </div>
          <div className="text-[10.5px] text-muted">{timeAgo(run.startedAt)} · {run.trigger}</div>
        </div>
        <div className="flex items-center gap-1.5">
          {run.results.map((r) => (
            <span key={r.breakpointId} title={`${r.name}: ${r.before} → ${r.after}`}
              className="text-[10.5px] tabular-nums rounded-md border border-line px-1.5 py-0.5">
              <span className="text-muted">{r.before}→</span><span style={{ color: scoreColor(r.after) }}>{r.after}</span>
            </span>
          ))}
        </div>
        <ChevronDown className={cx("size-3.5 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {run.pr && (
        <a href={run.pr.url} target="_blank" rel="noreferrer"
          className="mx-3 mb-2.5 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/15">
          <GitPullRequest className="size-3.5" /> Pull request #{run.pr.number}
          {run.changesAdded > 0 && <span className="text-emerald-200/70">· {run.changesAdded} change(s)</span>}
          <ExternalLink className="size-3 ml-auto" />
        </a>
      )}
      {run.comments && run.comments.posted + run.comments.updated + run.comments.resolved > 0 && (
        <div className="mx-3 mb-2.5 flex items-center gap-2 text-[11px] text-muted">
          <MessageSquare className="size-3.5" /> Figma: {describeSync(run.comments)}
        </div>
      )}
      {open && (
        <div ref={logRef} className="mx-3 mb-3 rounded-lg border border-line bg-panel p-2.5 font-mono text-[10.5px] space-y-0.5 max-h-48 overflow-auto scroll-thin">
          {run.log.map((l, i) => <div key={i} className="text-zinc-400">› {l.message}</div>)}
        </div>
      )}
    </div>
  );
}

function Toggle({ label, hint, checked, disabled, onChange }: {
  label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <label className={cx("flex items-start gap-3 px-3.5 py-2.5", disabled ? "opacity-60" : "cursor-pointer")}>
      <div className="flex-1">
        <div className="text-xs">{label}</div>
        <div className="text-[11px] text-muted leading-snug mt-0.5">{hint}</div>
      </div>
      <input type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className={cx("mt-0.5 h-4 w-7 shrink-0 rounded-full p-0.5 transition-colors", checked ? "bg-violet-500" : "bg-zinc-700")}>
        <span className={cx("block size-3 rounded-full bg-white transition-transform", checked && "translate-x-3")} />
      </span>
    </label>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-xs text-rose-200 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5">
      <AlertTriangle className="size-3.5 shrink-0 mt-px" /> <div>{children}</div>
    </div>
  );
}

function timeAgo(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
