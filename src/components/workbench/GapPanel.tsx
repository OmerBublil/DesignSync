"use client";
import { useMemo, useState } from "react";
import { Check, EyeOff, RotateCcw, Sparkles, Wand2 } from "lucide-react";
import type { Gap, Scan } from "@/lib/types";
import { Badge, Button, cx, Empty, SeverityDot, Swatch } from "../ui";
import { categoryLabel, groupGaps, isColor, type GapGroup } from "./shared";

interface Props {
  scan: Scan | null;
  activeGapId: string | null;
  onFocus: (g: Gap) => void;
  onFix: (gaps: Gap[]) => void;
  onStatus: (gaps: Gap[], status: Gap["status"]) => void;
  onReview: () => void;
  reviewing: boolean;
  aiEnabled: boolean;
}

type StatusFilter = "open" | "fixed" | "ignored";

export default function GapPanel({ scan, activeGapId, onFocus, onFix, onStatus, onReview, reviewing, aiEnabled }: Props) {
  const [status, setStatus] = useState<StatusFilter>("open");
  const [category, setCategory] = useState<Gap["category"] | "all">("all");

  const counts = useMemo(() => {
    const c = { open: 0, fixed: 0, ignored: 0, high: 0, medium: 0, low: 0 };
    for (const g of scan?.gaps ?? []) {
      c[g.status]++;
      if (g.status === "open") c[g.severity]++;
    }
    return c;
  }, [scan]);

  const categories = useMemo(() => {
    const m = new Map<Gap["category"], number>();
    for (const g of scan?.gaps ?? []) if (g.status === status) m.set(g.category, (m.get(g.category) ?? 0) + 1);
    return [...m.entries()];
  }, [scan, status]);

  const groups = useMemo(
    () => groupGaps((scan?.gaps ?? []).filter((g) => g.status === status && (category === "all" || g.category === category))),
    [scan, status, category]
  );

  if (!scan) {
    return (
      <Empty icon={<Sparkles className="size-6" />} title="No scan yet">
        Run a scan to compare the live site with the design. Gaps will appear here, sorted by severity.
      </Empty>
    );
  }

  const total = scan.gaps.length || 1;
  const progress = Math.round(((counts.fixed + counts.ignored) / total) * 100);

  return (
    <div className="flex flex-col min-h-0 h-full">
      {/* Summary */}
      <div className="p-3 border-b border-line space-y-3">
        <div className="flex items-center gap-3">
          <ScoreRing value={scan.review?.score ?? Math.max(0, Math.round(100 - scan.mismatchPercent * 2 - counts.high * 3 - counts.medium))} ai={!!scan.review} />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium">{counts.open} open gaps</div>
            <div className="flex gap-2.5 mt-1 text-[11px] text-muted">
              <span className="flex items-center gap-1"><SeverityDot severity="high" />{counts.high}</span>
              <span className="flex items-center gap-1"><SeverityDot severity="medium" />{counts.medium}</span>
              <span className="flex items-center gap-1"><SeverityDot severity="low" />{counts.low}</span>
              <span className="ml-auto">{scan.mismatchPercent}% px diff</span>
            </div>
            <div className="mt-2 h-1 rounded-full bg-panel-2 overflow-hidden">
              <div className="h-full bg-emerald-400 transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        </div>
        {scan.review ? (
          <div className="text-xs leading-relaxed text-zinc-300 bg-violet-500/5 border border-violet-500/20 rounded-lg p-2.5 max-h-36 overflow-auto scroll-thin">
            <div className="flex items-center gap-1 text-violet-300 font-medium mb-1"><Sparkles className="size-3" /> Claude review</div>
            {scan.review.summary}
          </div>
        ) : (
          <Button size="sm" className="w-full" onClick={onReview} loading={reviewing} disabled={!aiEnabled} title={aiEnabled ? "" : "Add ANTHROPIC_API_KEY"}>
            <Sparkles className="size-3.5 text-violet-300" /> Review with Claude
          </Button>
        )}
        {scan.warnings.length > 0 && (
          <div className="text-[11px] text-amber-200/80 space-y-0.5">
            {scan.warnings.map((w) => <div key={w}>⚠ {w}</div>)}
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="px-3 pt-2.5 pb-2 border-b border-line space-y-2">
        <div className="flex gap-1 text-xs">
          {(["open", "fixed", "ignored"] as StatusFilter[]).map((s) => (
            <button
              key={s}
              onClick={() => { setStatus(s); setCategory("all"); }}
              className={cx("px-2 py-1 rounded-md capitalize", status === s ? "bg-panel-2 text-ink" : "text-muted hover:text-ink")}
            >
              {s} <span className="text-muted">{counts[s]}</span>
            </button>
          ))}
        </div>
        {categories.length > 1 && (
          <div className="flex flex-wrap gap-1">
            <Chip on={category === "all"} onClick={() => setCategory("all")}>All</Chip>
            {categories.map(([c, n]) => (
              <Chip key={c} on={category === c} onClick={() => setCategory(c)}>{categoryLabel[c]} {n}</Chip>
            ))}
          </div>
        )}
      </div>

      {/* List */}
      <div className="flex-1 overflow-auto scroll-thin p-2 space-y-1.5">
        {groups.length === 0 && (
          <Empty icon={<Check className="size-6" />} title={status === "open" ? "No open gaps" : `Nothing ${status}`}>
            {status === "open" ? "Re-scan with your changes applied to verify the fixes." : undefined}
          </Empty>
        )}
        {groups.map((group) => (
          <GapCard
            key={group.key}
            group={group}
            active={group.gaps.some((g) => g.id === activeGapId)}
            onFocus={() => onFocus(group.head)}
            onFix={() => onFix(group.gaps)}
            onStatus={(s) => onStatus(group.gaps, s)}
          />
        ))}
      </div>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        "px-2 py-0.5 rounded-full text-[11px] border",
        on ? "border-violet-500/50 bg-violet-500/10 text-violet-200" : "border-line text-muted hover:text-ink"
      )}
    >
      {children}
    </button>
  );
}

function Value({ v }: { v: string }) {
  return (
    <span className="font-mono text-[11px] inline-flex items-center gap-1 max-w-full truncate">
      {isColor(v) && <Swatch color={v.split(" ").pop()!} />}
      {v}
    </span>
  );
}

function GapCard({ group, active, onFocus, onFix, onStatus }: {
  group: GapGroup; active: boolean; onFocus: () => void; onFix: () => void; onStatus: (s: Gap["status"]) => void;
}) {
  const g = group.head;
  const n = group.gaps.length;
  const fixable = g.suggestions.length > 0;
  return (
    <div
      onClick={onFocus}
      className={cx(
        "group rounded-lg border p-2.5 cursor-pointer transition-colors",
        active ? "border-violet-500/60 bg-violet-500/[0.07]" : "border-line bg-panel hover:border-[#34343f]"
      )}
    >
      <div className="flex items-start gap-2">
        <SeverityDot severity={g.severity} />
        <div className="flex-1 min-w-0 -mt-0.5">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium">{g.property}</span>
            {g.source === "ai" && <Sparkles className="size-3 text-violet-300" />}
            {n > 1 && <Badge className="!py-0">×{n} elements</Badge>}
          </div>
          <div className="text-[11px] text-muted truncate mt-0.5" title={g.selector}>
            {n > 1 ? group.gaps.map((x) => x.label).slice(0, 3).join(", ") + (n > 3 ? "…" : "") : g.label}
          </div>
          <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 items-center">
            <span className="text-[10px] uppercase tracking-wide text-muted">Design</span>
            <Value v={g.expected} />
            <span className="text-[10px] uppercase tracking-wide text-muted">Live</span>
            <Value v={g.actual} />
          </div>
          {g.explanation && <div className="text-[11px] text-zinc-400 mt-1.5 leading-snug">{g.explanation}</div>}
        </div>
      </div>
      <div className="flex gap-1 mt-2 justify-end opacity-70 group-hover:opacity-100">
        {g.status === "open" ? (
          <>
            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); onStatus("ignored"); }}>
              <EyeOff className="size-3" /> Ignore
            </Button>
            {fixable && (
              <Button size="sm" onClick={(e) => { e.stopPropagation(); onFix(); }}>
                <Wand2 className="size-3 text-violet-300" /> Fix{n > 1 ? ` all ${n}` : ""}
              </Button>
            )}
          </>
        ) : (
          <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); onStatus("open"); }}>
            <RotateCcw className="size-3" /> Reopen
          </Button>
        )}
      </div>
    </div>
  );
}

function ScoreRing({ value, ai }: { value: number; ai: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  const r = 20, c = 2 * Math.PI * r;
  const color = v >= 85 ? "#34d399" : v >= 65 ? "#fbbf24" : "#fb7185";
  return (
    <div className="relative size-12 shrink-0" title={ai ? "Fidelity score by Claude" : "Estimated fidelity score"}>
      <svg viewBox="0 0 48 48" className="size-12 -rotate-90">
        <circle cx="24" cy="24" r={r} stroke="#24242f" strokeWidth="4" fill="none" />
        <circle cx="24" cy="24" r={r} stroke={color} strokeWidth="4" fill="none" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} className="transition-all duration-700" />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-xs font-semibold">{v}</div>
    </div>
  );
}
