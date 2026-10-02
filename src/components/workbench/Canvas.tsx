"use client";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { scanImage } from "@/lib/client";
import { gapBoxes } from "@/lib/gapbox";
import type { Gap, Scan } from "@/lib/types";
import { cx } from "../ui";

function useSize<T extends HTMLElement>(): [RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setSize({ width: e.contentRect.width, height: e.contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

export interface OverlaySettings {
  on: boolean;
  opacity: number;
  difference: boolean;
}

/** Live, editable site (proxied + editor script) with optional design onion-skin. */
export function EditorCanvas({
  src, viewportWidth, iframeRef, designUrl, overlay, scrollY,
}: {
  src: string;
  viewportWidth: number;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  designUrl?: string;
  overlay: OverlaySettings;
  scrollY: number;
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  const scale = size.width ? Math.min(1, (size.width - 32) / viewportWidth) : 1;
  const innerH = size.height ? (size.height - 32) / scale : 800;

  return (
    <div ref={ref} className="absolute inset-0 checker overflow-hidden">
      <div className="absolute left-1/2 top-4 -translate-x-1/2 shadow-2xl shadow-black/50 rounded-md overflow-hidden ring-1 ring-white/10"
        style={{ width: viewportWidth * scale, height: innerH * scale }}>
        <div className="absolute left-0 top-0 origin-top-left" style={{ width: viewportWidth, height: innerH, transform: `scale(${scale})` }}>
          <iframe ref={iframeRef} src={src} title="Live site" className="absolute inset-0 w-full h-full bg-white border-0" />
          {overlay.on && designUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={designUrl}
              alt="Design overlay"
              className="absolute left-0 pointer-events-none select-none"
              style={{
                top: -scrollY,
                width: viewportWidth,
                opacity: overlay.opacity,
                mixBlendMode: overlay.difference ? "difference" : "normal",
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

const sevStroke = { high: "#fb7185", medium: "#fbbf24", low: "#38bdf8" };

function Markers({ scan, gaps, which, scale, activeId, onPick }: {
  scan: Scan; gaps: Gap[]; which: "design" | "live"; scale: number; activeId: string | null; onPick: (g: Gap) => void;
}) {
  return (
    <>
      {gaps.map((g) => {
        const b = gapBoxes(scan, g)[which];
        if (!b) return null;
        const active = g.id === activeId;
        return (
          <button
            key={g.id}
            data-gap={active ? "active" : undefined}
            onClick={() => onPick(g)}
            title={`${g.property}: ${g.expected} vs ${g.actual}`}
            className={cx("absolute rounded-[2px] transition-all", active ? "z-10" : "opacity-70 hover:opacity-100")}
            style={{
              left: b.x * scale - 2, top: b.y * scale - 2, width: b.width * scale + 4, height: b.height * scale + 4,
              outline: `${active ? 2.5 : 1.5}px solid ${sevStroke[g.severity]}`,
              background: active ? `${sevStroke[g.severity]}22` : "transparent",
            }}
          />
        );
      })}
    </>
  );
}

/** Design and live screenshots side by side with synced scroll and gap markers. */
export function CompareCanvas({ scan, gaps, activeId, onPick }: { scan: Scan; gaps: Gap[]; activeId: string | null; onPick: (g: Gap) => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const colW = Math.max(200, (size.width - 48) / 2);
  const scale = colW / scan.viewport.width;
  useEffect(() => {
    ref.current?.querySelector('[data-gap="active"]')?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeId, ref]);
  return (
    <div ref={ref} className="absolute inset-0 overflow-auto scroll-thin checker">
      <div className="flex gap-4 p-4 min-w-max">
        {(["design", "live"] as const).map((which) => (
          <div key={which} style={{ width: colW }}>
            <div className="sticky top-0 z-20 mb-2 text-[11px] uppercase tracking-wider text-muted">
              <span className="bg-bg/80 backdrop-blur px-2 py-1 rounded-md">{which === "design" ? "Design (Figma)" : "Live site"}</span>
            </div>
            <div className="relative shadow-xl ring-1 ring-white/10 bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={scanImage(scan.id, which === "design" ? "design.png" : "site.png")} alt={which} className="block w-full" />
              <Markers scan={scan} gaps={gaps} which={which} scale={scale} activeId={activeId} onPick={onPick} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Pixel diff heat-map with gap markers. */
export function DiffCanvas({ scan, gaps, activeId, onPick }: { scan: Scan; gaps: Gap[]; activeId: string | null; onPick: (g: Gap) => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const w = Math.min(size.width - 32, scan.viewport.width);
  const scale = w / scan.viewport.width;
  useEffect(() => {
    ref.current?.querySelector('[data-gap="active"]')?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeId, ref]);
  return (
    <div ref={ref} className="absolute inset-0 overflow-auto scroll-thin checker">
      <div className="p-4 flex justify-center">
        <div className="relative shadow-xl ring-1 ring-white/10" style={{ width: w }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={scanImage(scan.id, "diff.png")} alt="Pixel diff" className="block w-full" />
          <Markers scan={scan} gaps={gaps} which="design" scale={scale} activeId={activeId} onPick={onPick} />
        </div>
      </div>
    </div>
  );
}

export interface SliderSource { id: string; label: string; url: string }

function Picker({ sources, value, onChange, side }: { sources: SliderSource[]; value?: string; onChange: (v: string) => void; side: string }) {
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-muted">
      {side}
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className="h-7 rounded-md bg-panel-2 border border-line px-2 text-xs text-ink outline-none">
        {sources.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
    </label>
  );
}

/** Before/after comparison with a draggable divider. */
export function SliderCanvas({ sources, viewportWidth }: { sources: SliderSource[]; viewportWidth: number }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [leftId, setLeftId] = useState(sources[0]?.id);
  const [rightId, setRightId] = useState(sources[1]?.id ?? sources[0]?.id);
  const [pos, setPos] = useState(50);
  const dragging = useRef(false);
  const left = sources.find((s) => s.id === leftId) ?? sources[0];
  const right = sources.find((s) => s.id === rightId) ?? sources[1] ?? sources[0];
  const w = Math.min(Math.max(200, size.width - 32), viewportWidth);

  const move = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setPos(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };

  return (
    <div ref={ref} className="absolute inset-0 overflow-auto scroll-thin checker">
      <div className="sticky top-0 z-20 flex items-center justify-center gap-4 py-2 bg-bg/80 backdrop-blur border-b border-line">
        <Picker sources={sources} side="Left" value={left?.id} onChange={setLeftId} />
        <span className="text-[11px] text-muted">drag the handle ↔</span>
        <Picker sources={sources} side="Right" value={right?.id} onChange={setRightId} />
      </div>
      <div className="p-4 flex justify-center">
        <div
          className="relative select-none shadow-xl ring-1 ring-white/10 bg-white cursor-ew-resize"
          style={{ width: w }}
          onPointerDown={(e) => { dragging.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); move(e.clientX, e.currentTarget); }}
          onPointerMove={(e) => dragging.current && move(e.clientX, e.currentTarget)}
          onPointerUp={() => (dragging.current = false)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {left && <img src={left.url} alt={left.label} className="block w-full pointer-events-none" draggable={false} />}
          {right && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={right.url} alt={right.label} draggable={false}
              className="absolute left-0 top-0 w-full pointer-events-none"
              style={{ clipPath: `inset(0 0 0 ${pos}%)` }} />
          )}
          <div className="absolute top-0 bottom-0 w-0.5 bg-violet-400 shadow-[0_0_0_1px_#0006]" style={{ left: `${pos}%` }}>
            <div className="sticky top-1/2 -ml-[13px] size-7 rounded-full bg-violet-500 text-white grid place-items-center text-xs shadow-lg">↔</div>
          </div>
          <span className="absolute top-2 left-2 text-[10px] uppercase tracking-wider bg-black/70 text-white px-1.5 py-0.5 rounded">{left?.label}</span>
          <span className="absolute top-2 right-2 text-[10px] uppercase tracking-wider bg-violet-600/90 text-white px-1.5 py-0.5 rounded">{right?.label}</span>
        </div>
      </div>
    </div>
  );
}
