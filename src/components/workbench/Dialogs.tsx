"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Monitor, Plus, Smartphone, Sparkles, Tablet, Trash2, Wand2 } from "lucide-react";
import { api, type AutofixEvent } from "@/lib/client";
import { PRESET_BREAKPOINTS } from "@/lib/breakpoints";
import { scoreColor } from "@/lib/score";
import type { Breakpoint, Project, Scan } from "@/lib/types";
import { Button, cx, Spinner } from "../ui";
import { Modal } from "./Panels";

export const breakpointIcon = (bp: Breakpoint, cls = "size-3.5") =>
  bp.width <= 600 ? <Smartphone className={cls} /> : bp.width <= 1100 ? <Tablet className={cls} /> : <Monitor className={cls} />;

// ---------------------------------------------------------------------------
// Fix everything with AI
// ---------------------------------------------------------------------------
const PHASES = [
  { id: "baseline", label: "Measure the current page" },
  { id: "ai", label: "Claude fixes root causes" },
  { id: "rules", label: "Engine closes the remaining gaps" },
  { id: "verify", label: "Re-scan to verify" },
] as const;

function useCountUp(target: number | null, ms = 1200) {
  const [v, setV] = useState(target ?? 0);
  const from = useRef(target ?? 0);
  useEffect(() => {
    if (target === null) return;
    const start = performance.now(), a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      setV(Math.round(a + (target - a) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

export function AutofixDialog({ project, breakpoint, aiEnabled, onClose, onDone }: {
  project: Project; breakpoint: Breakpoint; aiEnabled: boolean;
  onClose: () => void; onDone: (scan: Scan, changes: Project["changes"]) => void;
}) {
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [phase, setPhase] = useState<string>("");
  const [log, setLog] = useState<string[]>([]);
  const [before, setBefore] = useState<number | null>(null);
  const [after, setAfter] = useState<number | null>(null);
  const [stats, setStats] = useState<{ before: { open: number; mismatch: number }; after: { open: number; mismatch: number } } | null>(null);
  const [aiReply, setAiReply] = useState("");
  const [error, setError] = useState("");
  const shown = useCountUp(after ?? before);

  const start = async () => {
    setState("running");
    setLog([]);
    try {
      await api.autofix(project.id, breakpoint.id, (e: AutofixEvent) => {
        if (e.type === "phase") { setPhase(e.phase); setLog((l) => [...l, e.message]); }
        if (e.type === "baseline") setBefore(e.score);
        if (e.type === "tool") setLog((l) => [...l, `  ↳ ${e.name}${e.detail ? ` · ${e.detail}` : ""}`]);
        if (e.type === "applied") {
          setLog((l) => [...l, `✓ ${e.count} change(s) from ${e.source === "ai" ? "Claude" : "the engine"}`]);
          if (e.reply) setAiReply(e.reply);
        }
        if (e.type === "done") {
          setAfter(e.after.score);
          setStats({ before: { open: e.before.open, mismatch: e.before.mismatch }, after: { open: e.after.open, mismatch: e.after.mismatch } });
          setState("done");
          onDone(e.scan, e.changes);
        }
        if (e.type === "error") { setError(e.error); setState("error"); }
      });
    } catch (e) {
      setError((e as Error).message);
      setState("error");
    }
  };

  const phaseIndex = PHASES.findIndex((p) => p.id === phase);
  return (
    <Modal title={`Fix everything — ${breakpoint.name}`} onClose={state === "running" ? () => {} : onClose}>
      <div className="p-5 space-y-4">
        <div className="flex items-center gap-5">
          <div className="relative size-24 shrink-0 rounded-full grid place-items-center"
            style={{ background: `conic-gradient(${scoreColor(shown)} ${shown * 3.6}deg, #24242f 0)` }}>
            <div className="absolute inset-[7px] rounded-full bg-panel" />
            <div className="relative text-center">
              <div className="text-2xl font-semibold tabular-nums">{before === null ? "–" : shown}</div>
              <div className="text-[10px] text-muted uppercase tracking-wide">score</div>
            </div>
          </div>
          <div className="flex-1 text-sm space-y-1.5">
            {PHASES.filter((p) => p.id !== "ai" || aiEnabled).map((p) => {
              const i = PHASES.findIndex((x) => x.id === p.id);
              const doneStep = state === "done" || i < phaseIndex;
              const current = state === "running" && i === phaseIndex;
              return (
                <div key={p.id} className={cx("flex items-center gap-2 text-xs", doneStep ? "text-emerald-300" : current ? "text-ink" : "text-muted")}>
                  {doneStep ? <Check className="size-3.5" /> : current ? <Spinner className="text-violet-300" /> : <span className="size-3.5 grid place-items-center"><span className="size-1.5 rounded-full bg-zinc-600" /></span>}
                  {p.label}
                </div>
              );
            })}
          </div>
        </div>

        {stats && (
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              ["Score", `${before} → ${after}`, (after ?? 0) >= (before ?? 0)],
              ["Open gaps", `${stats.before.open} → ${stats.after.open}`, stats.after.open <= stats.before.open],
              ["Pixel diff", `${stats.before.mismatch}% → ${stats.after.mismatch}%`, stats.after.mismatch <= stats.before.mismatch],
            ].map(([k, v, good]) => (
              <div key={String(k)} className="rounded-lg border border-line bg-bg p-2">
                <div className="text-[10.5px] text-muted uppercase tracking-wide">{k}</div>
                <div className={cx("text-sm font-semibold tabular-nums", good ? "text-emerald-300" : "text-rose-300")}>{v}</div>
              </div>
            ))}
          </div>
        )}

        {aiReply && state === "done" && (
          <div className="text-xs text-zinc-300 bg-violet-500/5 border border-violet-500/20 rounded-lg p-2.5 max-h-28 overflow-auto scroll-thin whitespace-pre-wrap">
            <div className="flex items-center gap-1 text-violet-300 font-medium mb-1"><Sparkles className="size-3" /> Claude</div>
            {aiReply}
          </div>
        )}

        {state === "idle" && (
          <p className="text-xs text-muted leading-relaxed">
            {aiEnabled
              ? "Claude groups the gaps by root cause (tokens, shared classes, spacing) and fixes them; the engine's exact CSS suggestions close whatever is left; then DesignSync re-scans to prove it."
              : "The engine applies its exact CSS suggestions to every open gap and re-scans to prove it. Add ANTHROPIC_API_KEY to let Claude fix root causes first."}
            {(project.breakpoints?.length ?? 1) > 1 && ` Size and spacing fixes are scoped to ${breakpoint.name} so other screen sizes stay intact.`}
          </p>
        )}
        {(state === "running" || log.length > 0) && state !== "done" && (
          <div className="rounded-lg bg-bg border border-line p-2.5 font-mono text-[10.5px] text-zinc-400 max-h-32 overflow-auto scroll-thin space-y-0.5">
            {log.slice(-12).map((l, i) => <div key={i} className="whitespace-pre">{l}</div>)}
          </div>
        )}
        {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5">{error}</div>}
      </div>
      <div className="flex justify-end gap-2 px-5 py-4 border-t border-line">
        {state !== "running" && <Button variant="ghost" onClick={onClose}>{state === "done" ? "Close" : "Cancel"}</Button>}
        {(state === "idle" || state === "error") && (
          <Button variant="primary" onClick={start}><Wand2 className="size-4" /> Fix everything</Button>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Breakpoints
// ---------------------------------------------------------------------------
type Row = Breakpoint & { figmaUrl?: string };

export function BreakpointsDialog({ project, onClose, onSave }: {
  project: Project; onClose: () => void; onSave: (rows: Row[]) => Promise<void>;
}) {
  const [rows, setRows] = useState<Row[]>(
    project.breakpoints?.length ? project.breakpoints : [{ id: "desktop", name: "Desktop", width: project.viewport.width }]
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isFigma = project.designSource === "figma";
  const update = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const missing = PRESET_BREAKPOINTS.filter((p) => !rows.some((r) => r.id === p.id));

  return (
    <Modal title="Responsive breakpoints" onClose={onClose}>
      <div className="p-5 space-y-3">
        <p className="text-xs text-muted leading-relaxed">
          Each breakpoint is scanned at its own width against its own design frame.
          {isFigma ? " Paste the Figma link of the frame for each size (or upload a plugin export from the ↑ menu)." : " Upload a design for each size from the ↑ menu."}
        </p>
        {rows.map((r, i) => (
          <div key={r.id} className="rounded-lg border border-line p-2.5 space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-violet-300">{breakpointIcon(r)}</span>
              <input value={r.name} onChange={(e) => update(i, { name: e.target.value })}
                className="h-8 flex-1 rounded-md bg-bg border border-line px-2 text-sm outline-none focus:border-violet-500/60" />
              <input type="number" value={r.width} onChange={(e) => update(i, { width: +e.target.value })}
                className="h-8 w-24 rounded-md bg-bg border border-line px-2 text-sm outline-none focus:border-violet-500/60" />
              <span className="text-xs text-muted">px</span>
              {r.id !== "desktop" && (
                <button onClick={() => setRows(rows.filter((_, j) => j !== i))} className="p-1.5 text-muted hover:text-rose-300" aria-label="Remove">
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </div>
            {isFigma && r.id !== "desktop" && (
              <input value={r.figmaUrl ?? ""} onChange={(e) => update(i, { figmaUrl: e.target.value })}
                placeholder={r.figmaNodeId ? `Frame ${r.figmaNodeId} — paste a new link to change` : "Figma link to this frame (optional)"}
                className="h-8 w-full rounded-md bg-bg border border-line px-2 text-xs outline-none focus:border-violet-500/60" />
            )}
          </div>
        ))}
        {missing.length > 0 && (
          <div className="flex gap-2">
            {missing.map((p) => (
              <Button key={p.id} size="sm" onClick={() => setRows([...rows, p].sort((a, b) => b.width - a.width))}>
                <Plus className="size-3" /> {p.name} {p.width}px
              </Button>
            ))}
          </div>
        )}
        {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5">{error}</div>}
      </div>
      <div className="flex justify-end gap-2 px-5 py-4 border-t border-line">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} onClick={async () => {
          setBusy(true);
          setError("");
          try { await onSave(rows); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); }
        }}>Save</Button>
      </div>
    </Modal>
  );
}
