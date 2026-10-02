// GET /api/scans/:id/report → a self-contained, shareable HTML QA report
// (images inlined as data URIs, print-friendly so it can be saved as PDF).
import { findBreakpoint } from "@/lib/breakpoints";
import { gapBoxes } from "@/lib/gapbox";
import { notFound } from "@/lib/http";
import { cropRegion } from "@/lib/pixel";
import { scoreColor } from "@/lib/score";
import { getProject, getScan, readScanFile } from "@/lib/store";
import type { Gap, ScanSummary } from "@/lib/types";

const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dataUri = (buf: Buffer) => `data:image/png;base64,${buf.toString("base64")}`;
const isColor = (v: string) => /^#([0-9a-f]{3,8})\b|^rgb/i.test(v.trim());
const valueHtml = (v: string) =>
  `${isColor(v) ? `<span class="sw" style="background:${esc(v.split(" ").pop())}"></span>` : ""}<code>${esc(v)}</code>`;

function historySvg(points: ScanSummary[]): string {
  if (points.length < 2) return "";
  const W = 520, H = 120, P = 24;
  const x = (i: number) => P + (i * (W - 2 * P)) / (points.length - 1);
  const y = (v: number) => H - P - (v / 100) * (H - 2 * P);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(" ");
  const grid = [0, 50, 100].map((v) => `<line x1="${P}" x2="${W - P}" y1="${y(v)}" y2="${y(v)}" stroke="#e5e7eb"/><text x="4" y="${y(v) + 4}" font-size="10" fill="#9ca3af">${v}</text>`).join("");
  const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.score)}" r="4" fill="#7c3aed" stroke="#fff" stroke-width="2"><title>${new Date(p.createdAt).toLocaleString()} — score ${p.score}, ${p.open} open</title></circle>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Fidelity score per scan">${grid}<path d="${d}" fill="none" stroke="#7c3aed" stroke-width="2"/>${dots}</svg>`;
}

export async function GET(_req: Request, ctx: RouteContext<"/api/scans/[id]/report">) {
  const { id } = await ctx.params;
  const scan = await getScan(id);
  if (!scan) return notFound("Scan not found");
  const project = await getProject(scan.projectId);
  if (!project) return notFound("Project not found");
  const bp = findBreakpoint(project, scan.breakpointId);
  const design = await readScanFile(id, "design.png");
  const site = await readScanFile(id, "site.png");
  const diff = await readScanFile(id, "diff.png");
  if (!design || !site || !diff) return notFound("Scan images missing");

  const open = scan.gaps.filter((g) => g.status === "open");
  const counts = { high: 0, medium: 0, low: 0 };
  open.forEach((g) => counts[g.severity]++);
  const history = (project.scanHistory ?? []).filter((h) => h.breakpointId === scan.breakpointId);

  const card = (g: Gap) => {
    const boxes = gapBoxes(scan, g);
    const thumb = (which: "design" | "live") => {
      const b = boxes[which];
      if (!b) return `<div class="thumb empty">${which === "design" ? "Not in design" : "Not on page"}</div>`;
      return `<img class="thumb" src="${dataUri(cropRegion(which === "design" ? design : site, b))}" alt="${which}">`;
    };
    return `<article class="gap ${g.severity}">
      <header><span class="dot"></span><b>${esc(g.property)}</b> <span class="muted">${esc(g.label)}</span>
        <span class="tag">${esc(g.category)}</span>${g.status !== "open" ? `<span class="tag ok">${esc(g.status)}</span>` : ""}</header>
      <div class="vals"><div><span class="k">Design</span>${valueHtml(g.expected)}</div><div><span class="k">Live</span>${valueHtml(g.actual)}</div></div>
      ${g.explanation ? `<p class="exp">${esc(g.explanation)}</p>` : ""}
      ${g.selector ? `<p class="sel"><code>${esc(g.selector)}</code></p>` : ""}
      <div class="thumbs"><figure>${thumb("design")}<figcaption>Design</figcaption></figure><figure>${thumb("live")}<figcaption>Live</figcaption></figure></div>
      ${g.suggestions.length ? `<p class="fix">Suggested fix: <code>${esc(g.suggestions.map((s) => `${s.property}: ${s.value}`).join("; "))}</code></p>` : ""}
    </article>`;
  };

  const ordered = [...scan.gaps].sort((a, b) =>
    (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) ||
    ["high", "medium", "low"].indexOf(a.severity) - ["high", "medium", "low"].indexOf(b.severity)
  ).slice(0, 80);

  const color = scoreColor(scan.score);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QA report — ${esc(project.name)} (${esc(bp.name)})</title>
<style>
  :root{--ink:#111827;--muted:#6b7280;--line:#e5e7eb;--bg:#fff;--soft:#f9fafb}
  *{box-sizing:border-box} body{margin:0;font:14px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif;color:var(--ink);background:var(--bg)}
  main{max-width:1080px;margin:0 auto;padding:40px 24px}
  h1{font-size:28px;margin:0 0 4px} h2{font-size:18px;margin:36px 0 12px}
  .muted{color:var(--muted)} code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;background:#f3f4f6;padding:1px 5px;border-radius:4px}
  .top{display:flex;gap:28px;align-items:center;flex-wrap:wrap;margin-top:24px}
  .score{width:110px;height:110px;border-radius:50%;display:grid;place-items:center;font-size:30px;font-weight:700;background:conic-gradient(${color} ${scan.score * 3.6}deg,#eef0f3 0);position:relative}
  .score::after{content:"";position:absolute;inset:10px;border-radius:50%;background:#fff} .score span{position:relative;z-index:1}
  .stats{display:grid;grid-template-columns:repeat(4,auto);gap:6px 28px} .stats b{font-size:22px;display:block}
  .summary{background:#f5f3ff;border:1px solid #ddd6fe;border-radius:12px;padding:14px 16px;margin-top:20px}
  .shots{display:grid;grid-template-columns:repeat(3,1fr);gap:12px} .shots figure{margin:0} .shots img{width:100%;border:1px solid var(--line);border-radius:8px}
  figcaption{font-size:12px;color:var(--muted);margin-top:4px}
  .gaps{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  .gap{border:1px solid var(--line);border-radius:12px;padding:14px;break-inside:avoid;background:#fff}
  .gap header{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
  .dot{width:9px;height:9px;border-radius:50%;display:inline-block} .high .dot{background:#e11d48} .medium .dot{background:#d97706} .low .dot{background:#0284c7}
  .tag{margin-left:auto;font-size:11px;border:1px solid var(--line);border-radius:6px;padding:0 6px;color:var(--muted)} .tag.ok{margin-left:4px;color:#047857;border-color:#a7f3d0}
  .vals{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:10px 0 6px} .k{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
  .sw{display:inline-block;width:12px;height:12px;border-radius:3px;border:1px solid #0002;vertical-align:-2px;margin-right:4px}
  .exp{margin:6px 0;color:#374151} .sel{margin:4px 0;font-size:12px;word-break:break-all} .fix{margin:8px 0 0;font-size:12px}
  .thumbs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px} .thumbs figure{margin:0}
  .thumb{width:100%;max-height:160px;object-fit:scale-down;object-position:center;background:var(--soft);border:1px solid var(--line);border-radius:6px}
  .thumb.empty{height:70px;display:grid;place-items:center;font-size:12px;color:var(--muted)}
  footer{margin-top:40px;color:var(--muted);font-size:12px}
  .print{position:fixed;top:16px;right:16px;padding:8px 14px;border-radius:8px;border:0;background:#7c3aed;color:#fff;font-weight:600;cursor:pointer}
  @media (max-width:760px){.gaps,.shots{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,auto)}}
  @media print{.print{display:none} main{padding:0} h2{break-after:avoid}}
</style></head><body><button class="print" onclick="print()">Save as PDF</button><main>
<p class="muted" style="margin:0">DesignSync · Design QA report</p>
<h1>${esc(project.name)} — ${esc(bp.name)} (${scan.viewport.width}px)</h1>
<p class="muted" style="margin:0">${esc(project.siteUrl)} · scanned ${esc(new Date(scan.createdAt).toLocaleString())}${scan.withChanges ? " · with DesignSync fixes applied" : ""}</p>
<div class="top">
  <div class="score"><span>${scan.score}</span></div>
  <div class="stats">
    <div><b>${open.length}</b><span class="muted">open gaps</span></div>
    <div><b style="color:#e11d48">${counts.high}</b><span class="muted">high</span></div>
    <div><b style="color:#d97706">${counts.medium}</b><span class="muted">medium</span></div>
    <div><b>${scan.mismatchPercent}%</b><span class="muted">pixel mismatch</span></div>
  </div>
  ${history.length > 1 ? `<div style="flex:1;min-width:260px"><div class="muted" style="font-size:12px">Fidelity score over ${history.length} scans</div>${historySvg(history)}</div>` : ""}
</div>
${scan.review ? `<div class="summary"><b>Claude review</b> · AI fidelity ${scan.review.score}/100<p style="margin:6px 0 0">${esc(scan.review.summary)}</p></div>` : ""}
<h2>Design vs. live</h2>
<div class="shots">
  <figure><img src="${dataUri(design)}" alt="Design"><figcaption>Design (Figma)</figcaption></figure>
  <figure><img src="${dataUri(site)}" alt="Live"><figcaption>Live site</figcaption></figure>
  <figure><img src="${dataUri(diff)}" alt="Diff"><figcaption>Pixel diff</figcaption></figure>
</div>
<h2>Gaps (${scan.gaps.length})</h2>
<div class="gaps">${ordered.map(card).join("")}</div>
<footer>Generated by DesignSync — design-to-code QA powered by Claude.</footer>
</main></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
