"use client";
import { useState } from "react";
import { MousePointer2, Undo2, Wand2 } from "lucide-react";
import { cssToHex } from "@/lib/color";
import type { Change, DesignNode, Scan } from "@/lib/types";
import { Button, cx, Empty, Swatch } from "../ui";
import { designForSelector, type ElementInfo } from "./shared";

interface Props {
  selected: ElementInfo | null;
  scan: Scan | null;
  changes: Change[];
  onChange: (props: Record<string, string>) => void;
  onReset: (property: string) => void;
}

const px = (n?: number) => (n === undefined || n === null ? undefined : `${Math.round(n * 100) / 100}px`);

function designValue(prop: string, nodes: DesignNode[]): string | undefined {
  const text = nodes.find((n) => n.type === "TEXT");
  const shape = nodes.find((n) => n.type !== "TEXT");
  const s = shape?.style;
  switch (prop) {
    case "font-size": return px(text?.style.fontSize);
    case "font-weight": return text?.style.fontWeight ? String(text.style.fontWeight) : undefined;
    case "line-height": return px(text?.style.lineHeight);
    case "letter-spacing": return text ? px(text.style.letterSpacing ?? 0) : undefined;
    case "color": return text?.style.color ? cssToHex(text.style.color) : undefined;
    case "font-family": return text?.style.fontFamily;
    case "background-color": return s?.backgroundColor ? cssToHex(s.backgroundColor) : undefined;
    case "border-radius": return px(s?.borderRadius);
    case "width": return shape ? px(shape.box.width) : undefined;
    case "height": return shape ? px(shape.box.height) : undefined;
    case "padding-top": return px(s?.paddingTop);
    case "padding-right": return px(s?.paddingRight);
    case "padding-bottom": return px(s?.paddingBottom);
    case "padding-left": return px(s?.paddingLeft);
    case "gap": return px(s?.gap);
  }
  return undefined;
}

const normalize = (prop: string, v: string) => {
  if (!v) return "";
  if (prop.includes("color")) return cssToHex(v).toLowerCase();
  if (prop === "font-family") return v.split(",")[0].replace(/["']/g, "").trim().toLowerCase();
  const n = parseFloat(v);
  if (!isNaN(n) && /px$|^\d/.test(v.trim())) return String(Math.round(n * 10) / 10);
  return v.trim().toLowerCase();
};

const SECTIONS: { title: string; props: string[] }[] = [
  { title: "Typography", props: ["font-family", "font-size", "font-weight", "line-height", "letter-spacing", "color", "text-align"] },
  { title: "Layout", props: ["width", "height", "translate", "display", "gap"] },
  { title: "Spacing", props: ["padding-top", "padding-right", "padding-bottom", "padding-left", "margin-top", "margin-right", "margin-bottom", "margin-left"] },
  { title: "Appearance", props: ["background-color", "border-radius", "opacity"] },
];

export default function Inspector({ selected, scan, changes, onChange, onReset }: Props) {
  if (!selected) {
    return (
      <Empty icon={<MousePointer2 className="size-6" />} title="Select an element">
        Click anything on the live page. Drag to move it, use the handles to resize, arrow keys to nudge (Shift = 10px),
        Enter to select the parent and hold Alt to measure distances.
      </Empty>
    );
  }
  const { design = [] } = designForSelector(scan, selected.selector);
  const own = changes.filter((c) => c.selector === selected.selector);
  const overridden = new Map(own.map((c) => [c.property, c.value]));

  const mismatches = SECTIONS.flatMap((s) => s.props).filter((p) => {
    const dv = designValue(p, design);
    return dv !== undefined && normalize(p, dv) !== normalize(p, overridden.get(p) ?? selected.styles[p] ?? "");
  });

  return (
    <div className="h-full overflow-auto scroll-thin">
      <div className="p-3 border-b border-line">
        <div className="font-mono text-xs text-violet-200 truncate" title={selected.selector}>{selected.name}</div>
        <div className="text-[11px] text-muted truncate mt-0.5" title={selected.selector}>{selected.selector}</div>
        {selected.text && <div className="text-[11px] text-zinc-400 mt-1.5 line-clamp-2">“{selected.text}”</div>}
        <div className="flex items-center gap-2 mt-2.5">
          <span className="text-[11px] text-muted font-mono">
            {Math.round(selected.rect.width)}×{Math.round(selected.rect.height)} @ {Math.round(selected.rect.x)},{Math.round(selected.rect.y)}
          </span>
          {design.length > 0 && (
            <span className="ml-auto text-[10.5px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 truncate max-w-[45%]" title={design.map((d) => d.name).join(", ")}>
              ↔ {design[0].name}
            </span>
          )}
        </div>
        {mismatches.length > 0 && (
          <Button
            size="sm"
            variant="primary"
            className="w-full mt-2.5"
            onClick={() => onChange(Object.fromEntries(mismatches.map((p) => [p, designValue(p, design)!])))}
          >
            <Wand2 className="size-3.5" /> Match design ({mismatches.length} properties)
          </Button>
        )}
      </div>

      {SECTIONS.map((section) => (
        <div key={section.title} className="px-3 py-2.5 border-b border-line">
          <div className="text-[10.5px] uppercase tracking-wider text-muted mb-1.5">{section.title}</div>
          <div className="space-y-1">
            {section.props.map((p) => (
              <PropRow
                key={`${selected.selector}-${p}-${overridden.get(p) ?? selected.styles[p] ?? ""}`}
                prop={p}
                value={overridden.get(p) ?? selected.styles[p] ?? ""}
                changed={overridden.has(p)}
                design={designValue(p, design)}
                onCommit={(v) => onChange({ [p]: v })}
                onReset={() => onReset(p)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function PropRow({ prop, value, changed, design, onCommit, onReset }: {
  prop: string; value: string; changed: boolean; design?: string; onCommit: (v: string) => void; onReset: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const isColorProp = prop.includes("color");
  const matches = design === undefined || normalize(prop, design) === normalize(prop, value);
  const commit = () => { if (draft.trim() && draft !== value) onCommit(draft.trim()); };
  const label = prop.replace("padding-", "pad-").replace("margin-", "mar-").replace("letter-spacing", "tracking").replace("background-color", "fill");

  return (
    <div className="grid grid-cols-[78px_1fr_auto] items-center gap-1.5">
      <span className={cx("text-[11px] truncate", changed ? "text-violet-300" : "text-muted")} title={prop}>{label}</span>
      <div className="flex items-center gap-1 min-w-0">
        {isColorProp && (
          <label className="relative shrink-0">
            <Swatch color={value} />
            <input type="color" className="absolute inset-0 opacity-0 cursor-pointer" value={cssToHex(value).slice(0, 7)}
              onChange={(e) => onCommit(e.target.value)} />
          </label>
        )}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setDraft(value);
            if ((e.key === "ArrowUp" || e.key === "ArrowDown") && /^-?[\d.]+px$/.test(draft)) {
              e.preventDefault();
              const n = parseFloat(draft) + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1);
              onCommit(`${Math.round(n * 10) / 10}px`);
            }
          }}
          className={cx(
            "w-full min-w-0 h-6 rounded-md bg-bg border px-1.5 font-mono text-[11px] outline-none focus:border-violet-500/60",
            changed ? "border-violet-500/40" : "border-line"
          )}
        />
      </div>
      <div className="flex items-center gap-0.5 w-[74px] justify-end">
        {design !== undefined && !matches && (
          <button onClick={() => onCommit(design)} title={`Design: ${design} — click to apply`}
            className="text-[10px] font-mono px-1 rounded bg-amber-400/10 text-amber-200 border border-amber-400/20 hover:bg-amber-400/20 truncate max-w-[60px]">
            {isColorProp ? <Swatch color={design} /> : design}
          </button>
        )}
        {design !== undefined && matches && <span className="text-[10px] text-emerald-400" title="Matches design">✓</span>}
        {changed && (
          <button onClick={onReset} className="p-0.5 text-muted hover:text-ink" title="Revert">
            <Undo2 className="size-3" />
          </button>
        )}
      </div>
    </div>
  );
}
