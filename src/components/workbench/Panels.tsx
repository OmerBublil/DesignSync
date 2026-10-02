"use client";
import { useState } from "react";
import { Check, Copy, Download, ExternalLink, FileUp, GitPullRequest, Layers, Redo2, Undo2, X } from "lucide-react";
import { changesToCss } from "@/lib/css";
import type { Change, Project } from "@/lib/types";
import { Badge, Button, cx, Empty, Spinner } from "../ui";

// ---------------------------------------------------------------------------
// Change set
// ---------------------------------------------------------------------------
export function ChangeList({ project, changes, canUndo, canRedo, onUndo, onRedo, onRemove, onFocus, onClear }: {
  project: Project; changes: Change[]; canUndo: boolean; canRedo: boolean;
  onUndo: () => void; onRedo: () => void; onRemove: (c: Change) => void; onFocus: (selector: string) => void; onClear: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const bySelector = new Map<string, Change[]>();
  for (const c of changes) bySelector.set(c.selector, [...(bySelector.get(c.selector) ?? []), c]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-1 p-2 border-b border-line">
        <Button size="sm" variant="ghost" onClick={onUndo} disabled={!canUndo} title="Undo (⌘Z)"><Undo2 className="size-3.5" /></Button>
        <Button size="sm" variant="ghost" onClick={onRedo} disabled={!canRedo} title="Redo (⇧⌘Z)"><Redo2 className="size-3.5" /></Button>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" disabled={!changes.length} onClick={async () => {
          await navigator.clipboard.writeText(changesToCss(changes));
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}>
          {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />} CSS
        </Button>
        <a href={`/api/projects/${project.id}/export`} className={cx(!changes.length && "pointer-events-none opacity-50")}>
          <Button size="sm" variant="ghost"><Download className="size-3.5" /> Export</Button>
        </a>
      </div>
      <div className="flex-1 overflow-auto scroll-thin p-2 space-y-1.5">
        {changes.length === 0 && (
          <Empty icon={<Layers className="size-6" />} title="No changes yet">
            Fix gaps, edit properties in the inspector, drag elements on the page or ask the AI agent. Every change lands here.
          </Empty>
        )}
        {[...bySelector.entries()].map(([sel, list]) => (
          <div key={sel} className="rounded-lg border border-line bg-panel">
            <button onClick={() => onFocus(sel)} className="w-full text-left px-2.5 pt-2 font-mono text-[11px] text-violet-200 truncate hover:text-violet-100" title={sel}>
              {sel.split(" > ").slice(-2).join(" > ")}
            </button>
            <div className="px-2.5 pb-2 pt-1 space-y-0.5">
              {list.map((c) => (
                <div key={c.id} className="group flex items-center gap-1.5 font-mono text-[11px]">
                  <span className="text-muted">{c.property}:</span>
                  <span className="text-emerald-300 truncate">{c.value}</span>
                  <Badge className="!py-0 !text-[9.5px] ml-auto">{c.source}</Badge>
                  <button onClick={() => onRemove(c)} className="opacity-0 group-hover:opacity-100 text-muted hover:text-rose-300" title="Remove">
                    <X className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ))}
        {changes.length > 0 && (
          <div className="flex justify-end pt-1">
            <Button size="sm" variant="danger" onClick={onClear}>Discard all</Button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Design upload (image / Figma export sources)
// ---------------------------------------------------------------------------
export function UploadDialog({ project, breakpointName, onClose, onSubmit, onRefresh }: {
  project: Project; breakpointName?: string; onClose: () => void; onSubmit: (form: FormData) => void; onRefresh: () => void;
}) {
  const [png, setPng] = useState<File | null>(null);
  const [json, setJson] = useState<File | null>(null);
  const isFigma = project.designSource === "figma";
  const needsJson = project.designSource === "figma-json" || isFigma;
  const ok = png && (!needsJson || json);
  return (
    <Modal title={`Target design${breakpointName ? ` — ${breakpointName}` : ""}`} onClose={onClose}>
      <div className="p-5 space-y-3">
        {isFigma && (
          <div className="rounded-lg border border-line bg-bg p-3 text-xs text-muted leading-relaxed space-y-2">
            <div>
              The design is fetched from the Figma API once and cached. Free Figma plans allow only a few API reads per month,
              so you can also export the frame with the DesignSync Figma plugin
              (<i>Plugins → Development → DesignSync → Export selected frame</i>) and upload it below.
            </div>
            <Button size="sm" onClick={onRefresh}>Refresh from Figma API</Button>
          </div>
        )}
        <p className="text-xs text-muted leading-relaxed">
          {isFigma
            ? "Upload the two files the plugin downloaded (.figma.json and .png)."
            : needsJson
            ? "Export the frame JSON (GET /v1/files/:key/nodes?ids=<frame>) and the frame as PNG at 1x."
            : "Upload a full-page PNG of the design exported at 1x (same width as the desktop layout). Claude Vision will extract the layers."}
        </p>
        <FilePick label="Design PNG" accept="image/png" file={png} onFile={setPng} />
        {needsJson && <FilePick label="Figma JSON" accept="application/json,.json" file={json} onFile={setJson} />}
      </div>
      <div className="flex justify-end gap-2 px-5 py-4 border-t border-line">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!ok} onClick={() => {
          const f = new FormData();
          if (png) f.set("designImage", png);
          if (json) f.set("figmaJson", json);
          onSubmit(f);
        }}>Upload & scan</Button>
      </div>
    </Modal>
  );
}

function FilePick({ label, accept, file, onFile }: { label: string; accept: string; file: File | null; onFile: (f: File | null) => void }) {
  return (
    <label className="flex items-center gap-3 rounded-lg border border-dashed border-line p-3 cursor-pointer hover:border-violet-500/40">
      <FileUp className="size-4 text-violet-300" />
      <div className="flex-1 min-w-0">
        <div className="text-xs font-medium">{label}</div>
        <div className="text-[11px] text-muted truncate">{file ? file.name : "Choose a file…"}</div>
      </div>
      <input type="file" accept={accept} className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
    </label>
  );
}

// ---------------------------------------------------------------------------
// Pull request flow
// ---------------------------------------------------------------------------
export function PrDialog({ project, changes, onClose, onOpen, onSaveRepo }: {
  project: Project; changes: Change[]; onClose: () => void;
  onOpen: (onEvent: (e: { type: string; message?: string; error?: string; pr?: { url: string; number: number; files: string[] } }) => void) => Promise<void>;
  onSaveRepo: (repo: string, base: string) => Promise<void>;
}) {
  const [repo, setRepo] = useState(project.repo ? `${project.repo.owner}/${project.repo.repo}` : "");
  const [base, setBase] = useState(project.repo?.baseBranch ?? "main");
  const [log, setLog] = useState<string[]>([]);
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [result, setResult] = useState<{ url: string; number: number; files: string[] } | null>(null);
  const [error, setError] = useState("");

  const start = async () => {
    setState("running");
    setLog([]);
    setError("");
    try {
      if (!project.repo || repo !== `${project.repo.owner}/${project.repo.repo}` || base !== project.repo.baseBranch) await onSaveRepo(repo, base);
      await onOpen((e) => {
        if (e.type === "progress" && e.message) setLog((l) => [...l, e.message!]);
        if (e.type === "done" && e.pr) { setResult(e.pr); setState("done"); }
        if (e.type === "error") { setError(e.error ?? "Failed"); setState("error"); }
      });
    } catch (e) {
      setError((e as Error).message);
      setState("error");
    }
  };

  return (
    <Modal title="Open a pull request" onClose={onClose}>
      <div className="p-5 space-y-4">
        <p className="text-xs text-muted leading-relaxed">
          Claude reads the repository, finds the code behind each of the <b className="text-ink">{changes.length} change(s)</b> and
          edits it in your codebase&apos;s style (CSS, modules, Tailwind or tokens). The edits are committed to a new branch.
        </p>
        <div className="grid grid-cols-[1fr_110px] gap-2">
          <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/repo" disabled={state === "running"}
            className="h-9 rounded-lg bg-bg border border-line px-3 text-sm outline-none focus:border-violet-500/60" />
          <input value={base} onChange={(e) => setBase(e.target.value)} disabled={state === "running"}
            className="h-9 rounded-lg bg-bg border border-line px-3 text-sm outline-none focus:border-violet-500/60" />
        </div>
        {(log.length > 0 || state === "running") && (
          <div className="rounded-lg bg-bg border border-line p-3 font-mono text-[11px] space-y-1 max-h-48 overflow-auto scroll-thin">
            {log.map((l, i) => <div key={i} className="text-zinc-400">› {l}</div>)}
            {state === "running" && <div className="flex items-center gap-2 text-violet-300"><Spinner /> working…</div>}
          </div>
        )}
        {state === "done" && result && (
          <a href={result.url} target="_blank" rel="noreferrer"
            className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200 hover:bg-emerald-500/15">
            <GitPullRequest className="size-4" /> Pull request #{result.number} — {result.files.length} file(s) changed
            <ExternalLink className="size-3.5 ml-auto" />
          </a>
        )}
        {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5">{error}</div>}
        {project.pullRequests.length > 0 && state === "idle" && (
          <div className="text-[11px] text-muted">
            Previous: {project.pullRequests.slice(0, 3).map((p) => (
              <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="text-violet-300 hover:underline mr-2">#{p.number}</a>
            ))}
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 px-5 py-4 border-t border-line">
        <Button variant="ghost" onClick={onClose}>{state === "done" ? "Close" : "Cancel"}</Button>
        {state !== "done" && (
          <Button variant="primary" onClick={start} loading={state === "running"} disabled={!repo || !changes.length}>
            <GitPullRequest className="size-4" /> Create pull request
          </Button>
        )}
      </div>
    </Modal>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm grid place-items-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-center justify-between px-5 h-14 border-b border-line">
          <div className="font-medium">{title}</div>
          <button onClick={onClose} className="p-1 text-muted hover:text-ink"><X className="size-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
