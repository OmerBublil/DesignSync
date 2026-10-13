"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ChevronLeft, Columns2, Eye, FileText, GitPullRequest, Hand, Layers, MessageSquare, MousePointer2, RefreshCw, ScanSearch, Settings2, Sparkles,
  SplitSquareHorizontal, SquareSplitHorizontal, Upload,
} from "lucide-react";
import { getBreakpoints } from "@/lib/breakpoints";
import { api, reportUrl, scanImage, type Health } from "@/lib/client";
import { describeSync } from "@/lib/comment-summary";
import { changesToCss, mediaFor, uid, upsert } from "@/lib/css";
import type { Change, ChatMessage, Gap, Project, Scan } from "@/lib/types";
import { Button, cx, Logo, Spinner } from "../ui";
import { CompareCanvas, DiffCanvas, EditorCanvas, SliderCanvas, type OverlaySettings, type SliderSource } from "./Canvas";
import { AutopilotButton, AutopilotDialog, useAutopilot } from "./Autopilot";
import { AutofixDialog, BreakpointsDialog, breakpointIcon } from "./Dialogs";
import ChatPanel from "./ChatPanel";
import GapPanel from "./GapPanel";
import Inspector from "./Inspector";
import { ChangeList, PrDialog, UploadDialog } from "./Panels";
import type { ElementInfo, FrameMessage, View } from "./shared";

const SCAN_STEPS = ["Loading the design", "Rendering the live site", "Matching elements", "Computing gaps & pixel diff"];

export default function Workbench({ projectId }: { projectId: string }) {
  const search = useSearchParams();
  const [project, setProject] = useState<Project | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // Change set + undo/redo history
  const [changes, setChanges] = useState<Change[]>([]);
  const [past, setPast] = useState<Change[][]>([]);
  const [future, setFuture] = useState<Change[][]>([]);

  const [view, setView] = useState<View>("editor");
  const [mode, setMode] = useState<"edit" | "browse">("edit");
  const [overlay, setOverlay] = useState<OverlaySettings>({ on: false, opacity: 0.5, difference: false });
  const [leftTab, setLeftTab] = useState<"gaps" | "changes">("gaps");
  const [rightTab, setRightTab] = useState<"inspect" | "ai">("inspect");
  const [selected, setSelected] = useState<ElementInfo | null>(null);
  const [activeGap, setActiveGap] = useState<string | null>(null);
  const [scrollY, setScrollY] = useState(0);
  const [frameTick, setFrameTick] = useState(0); // bumps when the iframe (re)loads

  const [scanning, setScanning] = useState(false);
  const [scanStep, setScanStep] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [showPr, setShowPr] = useState(false);
  const [showAutofix, setShowAutofix] = useState(false);
  const [showBreakpoints, setShowBreakpoints] = useState(false);
  const [showAutopilot, setShowAutopilot] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [bpId, setBpId] = useState("desktop");
  const [scopeToBp, setScopeToBp] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const changesRef = useRef(changes);
  changesRef.current = changes;

  const breakpoints = useMemo(() => (project ? getBreakpoints(project) : []), [project]);
  const bp = breakpoints.find((b) => b.id === bpId) ?? breakpoints[0];
  const currentMedia = bp ? mediaFor(bp, breakpoints) : undefined;
  const editMedia = scopeToBp ? currentMedia : undefined;
  const editMediaRef = useRef(editMedia);
  editMediaRef.current = editMedia;
  const history = useMemo(
    () => (project?.scanHistory ?? []).filter((h) => h.breakpointId === bp?.id),
    [project, bp]
  );
  const refreshProject = useCallback(async () => {
    const fresh = await api.project(projectId);
    setProject(fresh);
  }, [projectId]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? "" : t)), 3500);
  };

  // ---------- Autopilot ----------
  // A finished run changed the change set and scans on the server: take them over.
  const bpIdRef = useRef(bpId);
  bpIdRef.current = bpId;
  const autopilot = useAutopilot(projectId, showAutopilot, async (run) => {
    const fresh = await api.project(projectId).catch(() => null);
    if (!fresh) return;
    setProject(fresh);
    setChanges(fresh.changes);
    setPast([]);
    setFuture([]);
    const sid = fresh.lastScanByBreakpoint?.[bpIdRef.current];
    if (sid) setScan(await api.getScan(sid).catch(() => null));
    notify(run.status === "error" ? `Autopilot stopped: ${run.error}`
      : run.pr ? `Autopilot opened pull request #${run.pr.number}`
      : `Autopilot finished — ${run.changesAdded} change(s)`);
  });

  // ---------- Load ----------
  useEffect(() => {
    (async () => {
      try {
        const p = await api.project(projectId);
        setProject(p);
        setChanges(p.changes);
        const first = getBreakpoints(p)[0];
        setBpId(first.id);
        setScopeToBp(getBreakpoints(p).length > 1);
        const sid = p.lastScanByBreakpoint?.[first.id] ?? (first.id === "desktop" ? p.lastScanId : undefined);
        if (sid) setScan(await api.getScan(sid));
        setChat(await api.chatHistory(projectId));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
    api.health().then(setHealth).catch(() => {});
  }, [projectId]);

  // ---------- Frame messaging ----------
  const post = useCallback((msg: FrameMessage) => {
    iframeRef.current?.contentWindow?.postMessage({ ...msg, target: "designsync" }, "*");
  }, []);

  // Push the change set to the live preview and persist it (debounced).
  useEffect(() => {
    if (!project) return;
    post({ type: "setCss", css: changesToCss(changes) });
    const t = setTimeout(() => api.saveChanges(project.id, changes).catch(() => notify("Could not save changes")), 400);
    return () => clearTimeout(t);
  }, [changes, project, post, frameTick]);

  useEffect(() => {
    post({ type: "mode", mode });
  }, [mode, post, frameTick]);

  const commit = useCallback((next: Change[]) => {
    setPast((p) => [...p.slice(-99), changesRef.current]);
    setFuture([]);
    setChanges(next);
  }, []);

  const addChanges = useCallback(
    (selector: string, props: Record<string, string>, source: Change["source"], gapId?: string) => {
      const now = new Date().toISOString();
      commit(upsert(changesRef.current, Object.entries(props).map(([property, value]) => ({
        id: uid(), selector, property, value, source, gapId, media: editMediaRef.current, createdAt: now,
      }))));
    },
    [commit]
  );

  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length) return p;
      setFuture((f) => [changesRef.current, ...f]);
      setChanges(p[p.length - 1]);
      return p.slice(0, -1);
    });
  }, []);
  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      setPast((p) => [...p, changesRef.current]);
      setChanges(f[0]);
      return f.slice(1);
    });
  }, []);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const m = e.data;
      if (!m || m.source !== "designsync") return;
      switch (m.type) {
        case "ds:ready":
          setFrameTick((t) => t + 1);
          post({ type: "setCss", css: changesToCss(changesRef.current) });
          break;
        case "ds:select":
          setSelected(m.info);
          break;
        case "ds:change":
          addChanges(m.selector, m.props, "visual");
          break;
        case "ds:scroll":
          setScrollY(m.y);
          break;
        case "ds:undo": undo(); break;
        case "ds:redo": redo(); break;
        case "ds:notfound": notify("That element is not on the live page (it may be missing)."); break;
        case "ds:steps":
          if (!m.ok) notify(`Preview steps stopped at step ${m.step}: ${m.error}`);
          break;
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [addChanges, post, undo, redo]);

  // Keyboard shortcuts in the workbench itself
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,textarea")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if (e.key === "o" && !e.metaKey && !e.ctrlKey) setOverlay((o) => ({ ...o, on: !o.on }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // ---------- Scan ----------
  const runScan = useCallback(async (form?: FormData, withChanges = false) => {
    if (!project) return;
    setShowUpload(false);
    setScanning(true);
    setScanStep(0);
    const timer = setInterval(() => setScanStep((s) => Math.min(s + 1, SCAN_STEPS.length - 1)), 2200);
    try {
      const f = form ?? new FormData();
      if (withChanges) f.set("withChanges", "true");
      f.set("breakpointId", bpId);
      const s = await api.scan(project.id, f);
      setScan(s);
      await refreshProject();
      setLeftTab("gaps");
      notify(`Scan complete — ${s.gaps.length} gaps found`);
    } catch (e) {
      const msg = (e as Error).message;
      if (/upload/i.test(msg) && project.designSource !== "figma") setShowUpload(true);
      notify(msg);
    } finally {
      clearInterval(timer);
      setScanning(false);
    }
  }, [project, bpId, refreshProject]);

  const switchBreakpoint = async (id: string) => {
    if (!project || id === bpId) return;
    setBpId(id);
    setScopeToBp(breakpoints.length > 1);
    setSelected(null);
    setActiveGap(null);
    const sid = project.lastScanByBreakpoint?.[id] ?? (id === "desktop" ? project.lastScanId : undefined);
    setScan(sid ? await api.getScan(sid).catch(() => null) : null);
  };

  const pickScan = async (scanId: string) => setScan(await api.getScan(scanId));

  const autoScanned = useRef(false);
  useEffect(() => {
    if (project && !project.lastScanId && search.get("autoscan") && !autoScanned.current) {
      autoScanned.current = true;
      runScan();
    }
  }, [project, search, runScan]);

  const review = async () => {
    if (!scan) return;
    setReviewing(true);
    try {
      setScan(await api.review(scan.id));
      await refreshProject();
      notify("Claude finished the review");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setReviewing(false);
    }
  };

  // Open gaps become comments on their Figma layers; later scans reply to them.
  const commentOnFigma = async () => {
    if (!scan) return;
    setCommenting(true);
    try {
      notify(`Figma comments: ${describeSync(await api.postFigmaComments(scan.id))}`);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setCommenting(false);
    }
  };

  // ---------- Gaps ----------
  const setGapStatus = async (gaps: Gap[], status: Gap["status"]) => {
    if (!scan) return;
    const ids = gaps.map((g) => g.id);
    setScan({ ...scan, gaps: scan.gaps.map((g) => (ids.includes(g.id) ? { ...g, status } : g)) });
    await api.setGapStatus(scan.id, ids, status).then(refreshProject).catch(() => notify("Could not update gap"));
  };

  const fixGaps = (gaps: Gap[]) => {
    const now = new Date().toISOString();
    const next: Change[] = [];
    for (const g of gaps) {
      if (!g.selector) continue;
      for (const s of g.suggestions) {
        next.push({ id: uid(), selector: g.selector, property: s.property, value: s.value, previous: g.actual, source: "gap", gapId: g.id, media: editMedia, createdAt: now });
      }
    }
    if (!next.length) return;
    commit(upsert(changesRef.current, next));
    setGapStatus(gaps, "fixed");
    notify(`Applied ${next.length} change(s)`);
    if (gaps[0].selector && view === "editor") post({ type: "flash", selector: gaps[0].selector });
  };

  const focusGap = (g: Gap) => {
    setActiveGap(g.id);
    if (view === "editor" && g.selector) {
      post({ type: "select", selector: g.selector });
      setTimeout(() => post({ type: "flash", selector: g.selector! }), 50);
    }
  };

  // ---------- Chat ----------
  const sendChat = async (text: string) => {
    if (!project) return;
    setSending(true);
    setChat((c) => [...c, { role: "user", content: text, createdAt: new Date().toISOString() }]);
    try {
      const res = await api.chat(project.id, text, selected?.selector, scan?.id);
      setChat((c) => [...c, res.message]);
      if (res.message.changes?.length) {
        commit(res.changes);
        notify(`Claude applied ${res.message.changes.length} change(s)`);
      }
      if (res.gapUpdates.length && scan) {
        setScan({
          ...scan,
          gaps: scan.gaps.map((g) => {
            const u = res.gapUpdates.find((x) => x.gapId === g.id);
            return u ? { ...g, status: u.status } : g;
          }),
        });
      }
    } catch (e) {
      setChat((c) => [...c, { role: "assistant", content: `⚠ ${(e as Error).message}`, createdAt: new Date().toISOString() }]);
    } finally {
      setSending(false);
    }
  };

  const hasSteps = !!(project?.steps?.length || project?.breakpoints?.some((b) => b.steps?.length) || project?.captureCss);
  const proxySrc = useMemo(
    () =>
      project
        ? `/api/proxy?url=${encodeURIComponent(project.siteUrl)}&project=${project.id}` +
          (hasSteps ? `&bp=${encodeURIComponent(bp?.id ?? "")}` : "")
        : "",
    // Reload only when the page or its steps change, not on every project save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project?.id, project?.siteUrl, hasSteps, hasSteps ? bp?.id : null]
  );
  const openGaps = useMemo(() => scan?.gaps.filter((g) => g.status === "open") ?? [], [scan]);
  const visibleChanges = useMemo(
    () => changes.filter((c) => !c.media || c.media === currentMedia),
    [changes, currentMedia]
  );
  const sliderSources = useMemo<SliderSource[]>(() => {
    if (!scan) return [];
    const out: SliderSource[] = [
      { id: "design", label: "Design", url: scanImage(scan.id, "design.png") },
      { id: "live", label: scan.withChanges ? "Live + fixes" : "Live", url: scanImage(scan.id, "site.png") },
    ];
    // Live re-stacked onto the design's sections: compare a section with its own design section.
    if (scan.aligned) out.splice(1, 0, { id: "aligned", label: "Live, aligned by section", url: scanImage(scan.id, "site-aligned.png") });
    const original = history.find((h) => !h.withChanges && h.scanId !== scan.id);
    if (original) out.push({ id: "before", label: "Before (first scan)", url: scanImage(original.scanId, "site.png") });
    const fixed = [...history].reverse().find((h) => h.withChanges && h.scanId !== scan.id);
    if (fixed) out.push({ id: "after", label: "After (latest fixes)", url: scanImage(fixed.scanId, "site.png") });
    return out;
  }, [scan, history]);

  if (error) {
    return (
      <div className="h-full grid place-items-center text-sm">
        <div className="text-center space-y-3">
          <div className="text-rose-300">{error}</div>
          <Link href="/" className="text-violet-300 hover:underline">← Back to projects</Link>
        </div>
      </div>
    );
  }
  if (!project) {
    return <div className="h-full grid place-items-center text-muted"><Spinner className="size-5" /></div>;
  }

  return (
    <div className="h-full flex flex-col">
      {/* ---------- Top bar ---------- */}
      <header className="h-12 shrink-0 border-b border-line bg-panel flex items-center gap-2 px-2.5">
        <Link href="/" className="flex items-center gap-1 text-muted hover:text-ink px-1.5 py-1 rounded-md hover:bg-white/5">
          <ChevronLeft className="size-4" /> <Logo size={20} />
        </Link>
        <div className="min-w-0 mr-2">
          <div className="text-sm font-medium truncate leading-tight">{project.name}</div>
          <a href={project.siteUrl} target="_blank" rel="noreferrer" className="text-[11px] text-muted truncate block leading-tight hover:text-ink">{project.siteUrl}</a>
        </div>

        <div className="flex items-center rounded-lg border border-line bg-bg p-0.5 ml-auto">
          {([
            ["editor", <MousePointer2 key="e" className="size-3.5" />, "Editor"],
            ["compare", <Columns2 key="c" className="size-3.5" />, "Compare"],
            ["slider", <SquareSplitHorizontal key="s" className="size-3.5" />, "Before / after"],
            ["diff", <SplitSquareHorizontal key="d" className="size-3.5" />, "Pixel diff"],
          ] as const).map(([v, icon, label]) => (
            <button key={v} onClick={() => setView(v)} disabled={v !== "editor" && !scan}
              className={cx("flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs disabled:opacity-40", view === v ? "bg-panel-2 text-ink shadow" : "text-muted hover:text-ink")}>
              {icon}{label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 ml-auto">
          <AutopilotButton state={autopilot.state} onClick={() => setShowAutopilot(true)} />
          <Button variant="ghost" size="sm" onClick={() => setShowUpload(true)} title="Design source / upload export"><Upload className="size-3.5" /></Button>
          {scan && (
            <a href={reportUrl(scan.id)} target="_blank" rel="noreferrer" title="Shareable QA report (HTML / PDF)">
              <Button variant="ghost" size="sm"><FileText className="size-3.5" /> Report</Button>
            </a>
          )}
          {scan && project.figma && (
            <Button variant="ghost" size="sm" onClick={commentOnFigma} loading={commenting}
              title="Post the open gaps as comments on the Figma layers (fixed ones get a reply)">
              {!commenting && <MessageSquare className="size-3.5" />} Comment
            </Button>
          )}
          {scan && changes.length > 0 && (
            <Button size="sm" onClick={() => runScan(undefined, true)} disabled={scanning} title="Re-scan with your changes applied">
              <RefreshCw className="size-3.5" /> Verify
            </Button>
          )}
          <Button size="sm" onClick={() => runScan()} loading={scanning}>
            {!scanning && <ScanSearch className="size-3.5" />} {scan ? "Re-scan" : "Run scan"}
          </Button>
          <Button size="sm" variant="primary" onClick={() => setShowPr(true)} disabled={!changes.length}>
            <GitPullRequest className="size-3.5" /> Open PR
          </Button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* ---------- Left: gaps & changes ---------- */}
        <aside className="w-[340px] shrink-0 border-r border-line bg-panel flex flex-col min-h-0">
          <Tabs value={leftTab} onChange={setLeftTab} items={[
            ["gaps", <><ScanSearch className="size-3.5" /> Gaps {scan && <span className="text-muted">{openGaps.length}</span>}</>],
            ["changes", <><Layers className="size-3.5" /> Changes {changes.length > 0 && <span className="text-muted">{changes.length}</span>}</>],
          ]} />
          <div className="flex-1 min-h-0">
            {leftTab === "gaps" ? (
              <GapPanel scan={scan} activeGapId={activeGap} onFocus={focusGap} onFix={fixGaps} onStatus={setGapStatus}
                onReview={review} reviewing={reviewing} aiEnabled={!!health?.anthropic}
                history={history} onPickScan={pickScan} onAutofix={() => setShowAutofix(true)} />
            ) : (
              <ChangeList project={project} changes={changes} canUndo={past.length > 0} canRedo={future.length > 0}
                onUndo={undo} onRedo={redo}
                onRemove={(c) => commit(changes.filter((x) => x.id !== c.id))}
                onClear={() => commit([])}
                onFocus={(sel) => { setView("editor"); post({ type: "select", selector: sel }); }} />
            )}
          </div>
        </aside>

        {/* ---------- Center: canvas ---------- */}
        <main className="flex-1 min-w-0 flex flex-col">
          {/* Canvas toolbar: breakpoints, edit scope and editor tools */}
          <div className="h-10 shrink-0 border-b border-line bg-panel/60 flex items-center gap-2 px-2.5">
            <div className="flex items-center rounded-lg border border-line bg-bg p-0.5">
              {breakpoints.map((b) => (
                <button key={b.id} onClick={() => switchBreakpoint(b.id)} title={`${b.name} · ${b.width}px`}
                  className={cx("flex items-center gap-1.5 h-6 px-2 rounded-md text-xs", bp?.id === b.id ? "bg-panel-2 text-ink shadow" : "text-muted hover:text-ink")}>
                  {breakpointIcon(b)}<span className="hidden xl:inline">{b.name}</span>
                  <span className="text-[10px] text-muted tabular-nums">{b.width}</span>
                </button>
              ))}
              <button onClick={() => setShowBreakpoints(true)} title="Edit breakpoints" className="h-6 px-1.5 text-muted hover:text-ink">
                <Settings2 className="size-3.5" />
              </button>
            </div>
            <button
              onClick={async () => setProject(await api.updateProject(project.id, { ignoreContent: !project.ignoreContent }))}
              title={project.ignoreContent
                ? "Design only: copy and photos may differ from the design (CMS content). Re-scan to apply."
                : "Copy changes count as gaps. Click to compare design only. Re-scan to apply."}
              className={cx("h-7 px-2 rounded-lg border text-[11px]", project.ignoreContent ? "border-sky-400/40 text-sky-200 bg-sky-400/10" : "border-line text-muted")}>
              {project.ignoreContent ? "Design only" : "Design + content"}
            </button>
            {breakpoints.length > 1 && (
              <button onClick={() => setScopeToBp(!scopeToBp)}
                title="Where new edits apply"
                className={cx("h-7 px-2 rounded-lg border text-[11px]", scopeToBp ? "border-amber-400/40 text-amber-200 bg-amber-400/10" : "border-line text-muted")}>
                Edits: {scopeToBp ? `${bp?.name} only` : "all sizes"}
              </button>
            )}
            {view === "editor" && (
              <div className="flex items-center gap-1 ml-auto">
                <button onClick={() => setMode(mode === "edit" ? "browse" : "edit")} title={mode === "edit" ? "Edit mode (click to browse the site)" : "Browse mode"}
                  className={cx("h-7 px-2 rounded-lg border text-xs flex items-center gap-1.5", mode === "edit" ? "border-violet-500/40 text-violet-200 bg-violet-500/10" : "border-line text-muted")}>
                  {mode === "edit" ? <MousePointer2 className="size-3.5" /> : <Hand className="size-3.5" />}
                  {mode === "edit" ? "Edit" : "Browse"}
                </button>
                <button onClick={() => setOverlay((o) => ({ ...o, on: !o.on }))} disabled={!scan} title="Design overlay (O)"
                  className={cx("h-7 px-2 rounded-lg border text-xs flex items-center gap-1.5 disabled:opacity-40", overlay.on ? "border-violet-500/40 text-violet-200 bg-violet-500/10" : "border-line text-muted")}>
                  <Eye className="size-3.5" /> Overlay
                </button>
                {overlay.on && (
                  <div className="flex items-center gap-2 h-7 px-2 rounded-lg border border-line">
                    <input type="range" min={0.1} max={1} step={0.05} value={overlay.opacity}
                      onChange={(e) => setOverlay({ ...overlay, opacity: +e.target.value })} className="w-20 accent-violet-500" />
                    <label className="text-[11px] text-muted flex items-center gap-1 cursor-pointer">
                      <input type="checkbox" checked={overlay.difference} onChange={(e) => setOverlay({ ...overlay, difference: e.target.checked })} className="accent-violet-500" />
                      Difference
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="flex-1 min-h-0 relative">
          <div className={cx("absolute inset-0", view !== "editor" && "invisible")}>
            <EditorCanvas src={proxySrc} viewportWidth={scan?.viewport.width ?? bp?.width ?? project.viewport.width} iframeRef={iframeRef}
              designUrl={scan ? scanImage(scan.id, "design.png") : undefined} overlay={overlay} scrollY={scrollY} />
          </div>
          {view === "compare" && scan && <CompareCanvas scan={scan} gaps={openGaps} activeId={activeGap} onPick={focusGap} />}
          {view === "slider" && scan && <SliderCanvas key={scan.id} sources={sliderSources} viewportWidth={scan.viewport.width} />}
          {view === "diff" && scan && <DiffCanvas scan={scan} gaps={openGaps} activeId={activeGap} onPick={focusGap} />}

          {scanning && (
            <div className="absolute inset-0 z-20 bg-bg/70 backdrop-blur-sm grid place-items-center">
              <div className="w-72 rounded-2xl border border-line bg-panel p-5 shadow-2xl">
                <div className="flex items-center gap-2 text-sm font-medium mb-4"><Spinner className="text-violet-300" /> Scanning…</div>
                <ol className="space-y-2">
                  {SCAN_STEPS.map((s, i) => (
                    <li key={s} className={cx("flex items-center gap-2 text-xs", i < scanStep ? "text-emerald-300" : i === scanStep ? "text-ink" : "text-muted")}>
                      <span className={cx("size-1.5 rounded-full", i < scanStep ? "bg-emerald-400" : i === scanStep ? "bg-violet-400 ds-pulse" : "bg-zinc-700")} />
                      {s}
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
          {toast && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 rounded-lg border border-line bg-panel-2/95 backdrop-blur px-3.5 py-2 text-xs shadow-xl">
              {toast}
            </div>
          )}
          </div>
        </main>

        {/* ---------- Right: inspector & AI ---------- */}
        <aside className="w-[330px] shrink-0 border-l border-line bg-panel flex flex-col min-h-0">
          <Tabs value={rightTab} onChange={setRightTab} items={[
            ["inspect", <><MousePointer2 className="size-3.5" /> Inspector</>],
            ["ai", <><Sparkles className="size-3.5 text-violet-300" /> AI agent</>],
          ]} />
          <div className="flex-1 min-h-0">
            {rightTab === "inspect" ? (
              <Inspector selected={selected} scan={scan} changes={visibleChanges}
                onChange={(props) => selected && addChanges(selected.selector, props, "manual")}
                onReset={(prop) => selected && commit(changes.filter((c) =>
                  !(c.selector === selected.selector && c.property === prop && (!c.media || c.media === currentMedia))))} />
            ) : (
              <ChatPanel messages={chat} sending={sending} enabled={!!health?.anthropic} selectedName={selected?.name}
                onSend={sendChat} onClear={async () => { await api.clearChat(project.id); setChat([]); }} />
            )}
          </div>
        </aside>
      </div>

      {showUpload && (
        <UploadDialog project={project} breakpointName={bp?.name} onClose={() => setShowUpload(false)} onSubmit={(f) => runScan(f)}
          onRefresh={() => { const f = new FormData(); f.set("refreshDesign", "true"); runScan(f); }} />
      )}
      {showAutofix && bp && (
        <AutofixDialog project={project} breakpoint={bp} aiEnabled={!!health?.anthropic}
          onClose={() => setShowAutofix(false)}
          onDone={async (s, next) => { setScan(s); commit(next); await refreshProject(); }} />
      )}
      {showAutopilot && (
        <AutopilotDialog projectId={project.id} state={autopilot.state} setState={autopilot.setState}
          hasRepo={!!project.repo} onClose={() => setShowAutopilot(false)} />
      )}
      {showBreakpoints && (
        <BreakpointsDialog project={project} onClose={() => setShowBreakpoints(false)}
          onSave={async (rows) => setProject(await api.updateProject(project.id, { breakpoints: rows }))} />
      )}
      {showPr && (
        <PrDialog project={project} changes={changes} onClose={() => setShowPr(false)}
          onSaveRepo={async (repo, baseBranch) => setProject(await api.updateProject(project.id, { repo, baseBranch }))}
          onOpen={async (onEvent) => {
            await api.openPr(project.id, (e) => {
              onEvent(e);
              if (e.type === "done" && e.pr) setProject((p) => p ? { ...p, pullRequests: [{ url: e.pr!.url, number: e.pr!.number, createdAt: new Date().toISOString() }, ...p.pullRequests] } : p);
            });
          }} />
      )}
    </div>
  );
}

function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, React.ReactNode][] }) {
  return (
    <div className="h-10 shrink-0 flex items-end gap-1 px-2 border-b border-line">
      {items.map(([v, label]) => (
        <button key={v} onClick={() => onChange(v)}
          className={cx("h-9 px-2.5 text-xs flex items-center gap-1.5 border-b-2 -mb-px", value === v ? "border-violet-400 text-ink" : "border-transparent text-muted hover:text-ink")}>
          {label}
        </button>
      ))}
    </div>
  );
}
