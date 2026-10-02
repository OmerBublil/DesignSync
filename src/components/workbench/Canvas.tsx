"use client";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { scanImage } from "@/lib/client";
import type { Box, Gap, Scan } from "@/lib/types";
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

function gapBoxes(scan: Scan, g: Gap): { design?: Box; live?: Box } {
  const dn = g.designNodeId ? scan.designNodes.find((n) => n.id === g.designNodeId) : undefined;
  const d = g.domNodeId ? scan.domNodes.find((n) => n.id === g.domNodeId) : undefined;
  return { design: dn?.box, live: d ? (dn?.type === "TEXT" ? d.textBox ?? d.box : d.box) : undefined };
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
