"use client";
// Fidelity score per scan — single-series line with hover tooltip.
import { useState } from "react";
import type { ScanSummary } from "@/lib/types";

export default function ScoreHistory({ points, activeScanId, onPick }: {
  points: ScanSummary[]; activeScanId?: string; onPick?: (scanId: string) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return null;
  const W = 300, H = 64, PX = 8, PY = 8;
  const x = (i: number) => PX + (i * (W - 2 * PX)) / (points.length - 1);
  const y = (v: number) => H - PY - (v / 100) * (H - 2 * PY);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(" ");
  const area = `${d} L${x(points.length - 1)},${H - PY} L${x(0)},${H - PY} Z`;
  const first = points[0].score, last = points[points.length - 1].score;
  const h = hover !== null ? points[hover] : null;

  return (
    <div className="relative">
      <div className="flex items-baseline justify-between text-[11px] text-muted mb-1">
        <span>Fidelity over {points.length} scans</span>
        <span className={last >= first ? "text-emerald-300" : "text-rose-300"}>
          {last >= first ? "+" : ""}{last - first} pts
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-16 overflow-visible" onMouseLeave={() => setHover(null)}
        role="img" aria-label={`Fidelity score per scan, from ${first} to ${last}`}>
        <defs>
          <linearGradient id="ds-hist" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#8b5cf6" stopOpacity=".25" />
            <stop offset="1" stopColor="#8b5cf6" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[50, 100].map((v) => <line key={v} x1={PX} x2={W - PX} y1={y(v)} y2={y(v)} stroke="#24242f" strokeDasharray="2 3" />)}
        <path d={area} fill="url(#ds-hist)" />
        <path d={d} fill="none" stroke="#8b5cf6" strokeWidth={2} strokeLinejoin="round" />
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PY} y2={H - PY} stroke="#8b8ba1" strokeWidth={1} />}
        {points.map((p, i) => (
          <g key={p.scanId}>
            <circle cx={x(i)} cy={y(p.score)} r={p.scanId === activeScanId ? 4.5 : 3.5}
              fill={p.withChanges ? "#34d399" : "#8b5cf6"} stroke="#111118" strokeWidth={2} />
            {/* generous invisible hit target */}
            <rect x={x(i) - (W / points.length) / 2} y={0} width={W / points.length} height={H} fill="transparent"
              className="cursor-pointer" onMouseEnter={() => setHover(i)} onClick={() => onPick?.(p.scanId)} />
          </g>
        ))}
      </svg>
      {h && (
        <div className="absolute z-10 -top-1 pointer-events-none rounded-md border border-line bg-panel-2 px-2 py-1 text-[11px] shadow-xl whitespace-nowrap"
          style={{ left: `${Math.min(70, Math.max(0, (x(hover!) / W) * 100 - 15))}%`, transform: "translateY(-100%)" }}>
          <b>{h.score}</b> · {h.open} open · {h.mismatchPercent}% px
          <div className="text-muted">{new Date(h.createdAt).toLocaleTimeString()} {h.withChanges ? "· with fixes" : "· original"}</div>
        </div>
      )}
    </div>
  );
}
