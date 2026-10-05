// Anthropic (Claude) integration: design extraction from images, scan review
// and the interactive design-fix agent.
import Anthropic from "@anthropic-ai/sdk";
import { config, ConfigError } from "./config";
import { cssToHex } from "./color";
import { cropPng } from "./pixel";
import { PNG } from "pngjs";
import { newId } from "./store";
import { findBreakpoint, getBreakpoints } from "./breakpoints";
import { mediaFor } from "./css";
import type { Change, DesignNode, DomNode, Gap, Project, Scan } from "./types";

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  const key = config.anthropicKey();
  if (!key) throw new ConfigError("Anthropic API", "ANTHROPIC_API_KEY");
  if (!client) client = new Anthropic({ apiKey: key });
  return client;
}

const pngBlock = (buf: Buffer): Anthropic.ImageBlockParam => ({
  type: "image",
  source: { type: "base64", media_type: "image/png", data: buf.toString("base64") },
});

/** Forces Claude to answer through a single tool and returns its input. */
async function structured<T>(opts: {
  system: string;
  content: Anthropic.ContentBlockParam[];
  tool: Anthropic.Tool;
  maxTokens?: number;
}): Promise<T> {
  // Some models don't accept a forced tool_choice, so we ask for the tool call
  // explicitly, accept JSON in plain text as a fallback, and retry once.
  const system = `${opts.system}\n\nRespond ONLY by calling the \`${opts.tool.name}\` tool exactly once with the complete result.`;
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: opts.content }];
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await anthropic().messages.create({
      model: config.anthropicModel(),
      max_tokens: opts.maxTokens ?? 8000,
      system,
      tools: [opts.tool],
      tool_choice: { type: "auto" },
      messages,
    });
    const block = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === opts.tool.name);
    if (block) return block.input as T;
    const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n");
    const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    if (json) {
      try {
        return JSON.parse(json) as T;
      } catch {
        /* fall through to retry */
      }
    }
    messages.push({ role: "assistant", content: res.content });
    messages.push({ role: "user", content: `Now call the ${opts.tool.name} tool with the result.` });
  }
  throw new Error("Claude did not return structured output");
}

export const DESIGN_EXPERT = `You are DesignSync, a senior design-QA engineer and front-end expert.
You specialise in pixel-perfect implementation: you compare a target design (Figma) with the
live implementation and find every visual gap — layout, spacing, sizing, typography (family,
size, weight, line-height, letter-spacing), colors, borders, radii, alignment and missing elements.
You think like a meticulous designer and fix like a pragmatic front-end developer: prefer
minimal, robust CSS changes (spacing, font, color tokens) over hacks like absolute positioning.`;

// ---------------------------------------------------------------------------
// 1) Design extraction from a static image (when no Figma file is available)
// ---------------------------------------------------------------------------

interface ExtractedEl {
  name: string;
  kind: "text" | "shape" | "image";
  text?: string;
  x: number; y: number; width: number; height: number;
  color?: string; backgroundColor?: string;
  fontSize?: number; fontWeight?: number; lineHeight?: number; borderRadius?: number;
  textAlign?: "left" | "center" | "right";
}

const EXTRACT_TOOL: Anthropic.Tool = {
  name: "submit_design_spec",
  description: "Submit every visible UI element of the design slice with pixel geometry and styles.",
  input_schema: {
    type: "object",
    properties: {
      elements: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Short semantic name, e.g. 'Hero title', 'Primary button'" },
            kind: { type: "string", enum: ["text", "shape", "image"] },
            text: { type: "string", description: "Exact text for text elements" },
            x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" },
            color: { type: "string", description: "Text color hex" },
            backgroundColor: { type: "string", description: "Fill hex for shapes/buttons/cards" },
            fontSize: { type: "number" }, fontWeight: { type: "number" }, lineHeight: { type: "number" },
            borderRadius: { type: "number" },
            textAlign: { type: "string", enum: ["left", "center", "right"] },
          },
          required: ["name", "kind", "x", "y", "width", "height"],
        },
      },
    },
    required: ["elements"],
  },
};

export async function extractDesignFromImage(png: Buffer): Promise<DesignNode[]> {
  const img = PNG.sync.read(png);
  const SLICE = 1100;
  const slices: { y: number; buf: Buffer; h: number }[] = [];
  for (let y = 0; y < img.height && slices.length < 8; y += SLICE) {
    const h = Math.min(SLICE, img.height - y);
    const out = new PNG({ width: img.width, height: h });
    PNG.bitblt(img, out, 0, y, img.width, h, 0, 0);
    slices.push({ y, h, buf: PNG.sync.write(out) });
  }
  const results = await Promise.all(
    slices.map((s) =>
      structured<{ elements: ExtractedEl[] }>({
        system: DESIGN_EXPERT,
        tool: EXTRACT_TOOL,
        content: [
          pngBlock(s.buf),
          {
            type: "text",
            text: `This is a slice (${img.width}x${s.h}px, starting at y=${s.y} of the full design) of a UI design.
List every visible element: each text layer (one per text block, exact characters), buttons/cards/sections with a solid fill,
and images/icons. Coordinates are in pixels relative to THIS slice's top-left corner. Estimate font size/weight/line-height
and colors as precisely as you can (hex). Skip elements cut off by the slice edge.`,
          },
        ],
      })
    )
  );
  const nodes: DesignNode[] = [];
  results.forEach((r, i) => {
    for (const e of r.elements ?? []) {
      const type = e.kind === "text" ? "TEXT" : e.kind === "image" ? "IMAGE" : "RECTANGLE";
      nodes.push({
        id: `ai-${i}-${nodes.length}`,
        name: e.name,
        type,
        box: { x: e.x, y: e.y + slices[i].y, width: e.width, height: e.height },
        text: type === "TEXT" ? e.text : undefined,
        style: {
          color: e.color, backgroundColor: e.backgroundColor, fontSize: e.fontSize, fontWeight: e.fontWeight,
          lineHeight: e.lineHeight, borderRadius: e.borderRadius, textAlign: e.textAlign,
        },
        depth: 1,
        meaningful: type !== "RECTANGLE" || !!e.backgroundColor,
      });
    }
  });
  return nodes;
}

// ---------------------------------------------------------------------------
// 2) Scan review: Claude validates engine findings and adds what it missed
// ---------------------------------------------------------------------------

const REVIEW_TOOL: Anthropic.Tool = {
  name: "submit_review",
  description: "Submit the design QA review.",
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "3-6 sentence executive summary of the biggest issues, markdown allowed" },
      score: { type: "number", description: "Design fidelity score 0-100 (100 = pixel perfect)" },
      gapNotes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            gapId: { type: "string" },
            verdict: { type: "string", enum: ["confirmed", "false_positive"] },
            explanation: { type: "string", description: "One sentence: why it matters / how to fix" },
          },
          required: ["gapId", "verdict", "explanation"],
        },
      },
      additionalGaps: {
        type: "array",
        description: "Visual differences you can see in the screenshots that are NOT in the list",
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            category: { type: "string", enum: ["position", "size", "color", "typography", "spacing", "radius", "missing", "other"] },
            property: { type: "string" },
            expected: { type: "string" },
            actual: { type: "string" },
            severity: { type: "string", enum: ["high", "medium", "low"] },
            selector: { type: "string", description: "CSS selector from the element list if you can identify it" },
            cssProperty: { type: "string" },
            cssValue: { type: "string" },
            explanation: { type: "string" },
          },
          required: ["label", "category", "property", "expected", "actual", "severity", "explanation"],
        },
      },
    },
    required: ["summary", "score", "gapNotes", "additionalGaps"],
  },
};

export function compactGap(g: Gap) {
  return {
    id: g.id, element: g.label, selector: g.selector, category: g.category, property: g.property,
    expected: g.expected, actual: g.actual, severity: g.severity, status: g.status,
    suggestion: g.suggestions.map((s) => `${s.property}: ${s.value}`).join("; ") || undefined,
  };
}

export function compactDom(d: DomNode) {
  const s = d.style;
  return {
    selector: d.selector, tag: d.tag, text: d.text?.slice(0, 80),
    box: [Math.round(d.box.x), Math.round(d.box.y), Math.round(d.box.width), Math.round(d.box.height)],
    font: s.fontSize ? `${s.fontWeight} ${s.fontSize}px/${s.lineHeight}px ${s.fontFamily?.split(",")[0]}` : undefined,
    color: cssToHex(s.color), bg: s.backgroundColor === "rgba(0, 0, 0, 0)" ? undefined : cssToHex(s.backgroundColor),
    radius: s.borderRadius || undefined,
    padding: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].join(" "),
    margin: [d.margin.top, d.margin.right, d.margin.bottom, d.margin.left].join(" "),
  };
}

export async function reviewScan(scan: Scan, designPng: Buffer, sitePng: Buffer) {
  const openGaps = scan.gaps.filter((g) => g.status === "open").slice(0, 80);
  const matchedDom = new Set(scan.matches.map((m) => m.domId));
  const interesting = scan.domNodes.filter((d) => matchedDom.has(d.id) || d.text).slice(0, 150).map(compactDom);
  const H = 1800;
  const review = await structured<{
    summary: string; score: number;
    gapNotes: { gapId: string; verdict: string; explanation: string }[];
    additionalGaps: {
      label: string; category: Gap["category"]; property: string; expected: string; actual: string;
      severity: Gap["severity"]; selector?: string; cssProperty?: string; cssValue?: string; explanation: string;
    }[];
  }>({
    system: DESIGN_EXPERT,
    tool: REVIEW_TOOL,
    maxTokens: 12000,
    content: [
      { type: "text", text: `IMAGE 1 = target design (top ${H}px). IMAGE 2 = live site (top ${H}px). Viewport ${scan.viewport.width}px wide.` },
      pngBlock(cropPng(designPng, H)),
      pngBlock(cropPng(sitePng, H)),
      {
        type: "text",
        text: `The automated engine found these gaps (JSON):\n${JSON.stringify(openGaps)}\n\n` +
          `Live DOM elements (selector, box=[x,y,w,h]):\n${JSON.stringify(interesting)}\n\n` +
          `Pixel mismatch: ${scan.mismatchPercent}%.\n` +
          `Tasks: (1) for each engine gap decide confirmed/false_positive with a one-line explanation; ` +
          `(2) list additional visible differences the engine missed (layout, missing/extra elements, imagery, alignment), ` +
          `using selectors from the DOM list when possible; (3) give a fidelity score and a short summary.`,
      },
    ],
  });

  const notes = new Map(review.gapNotes?.map((n) => [n.gapId, n]) ?? []);
  for (const g of scan.gaps) {
    const n = notes.get(g.id);
    if (!n) continue;
    g.explanation = n.explanation;
    if (n.verdict === "false_positive") g.status = "ignored";
  }
  for (const a of review.additionalGaps ?? []) {
    scan.gaps.push({
      id: newId(8), category: a.category, property: a.property, expected: a.expected, actual: a.actual,
      severity: a.severity, selector: a.selector, label: a.label, explanation: a.explanation, source: "ai",
      status: "open",
      suggestions: a.cssProperty && a.cssValue ? [{ property: a.cssProperty, value: a.cssValue }] : [],
    });
  }
  scan.review = { summary: review.summary, score: Math.round(review.score), createdAt: new Date().toISOString() };
  return scan;
}

// ---------------------------------------------------------------------------
// 3) Interactive agent: chat that inspects gaps and applies CSS changes
// ---------------------------------------------------------------------------

const AGENT_TOOLS: Anthropic.Tool[] = [
  {
    name: "list_gaps",
    description: "List detected design gaps. Optionally filter by status/category/severity.",
    input_schema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["open", "fixed", "ignored", "all"] },
        category: { type: "string" },
        severity: { type: "string", enum: ["high", "medium", "low"] },
      },
    },
  },
  {
    name: "inspect_element",
    description: "Get computed styles and geometry of live elements by CSS selector or by text content.",
    input_schema: {
      type: "object",
      properties: { selector: { type: "string" }, text: { type: "string" } },
    },
  },
  {
    name: "inspect_design",
    description: "Search target design layers by name or text and get their geometry/styles.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "apply_css",
    description:
      "Apply CSS changes to the live preview. They are added to the project's change set and later turned into a pull request. Use selectors from inspect_element/list_gaps.",
    input_schema: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              selector: { type: "string" },
              property: { type: "string", description: "kebab-case CSS property" },
              value: { type: "string" },
              gapId: { type: "string", description: "Gap this change fixes, if any" },
              scope: {
                type: "string",
                enum: ["all", "breakpoint"],
                description: "all = every screen width (default). breakpoint = only the breakpoint being scanned (wrapped in a media query).",
              },
            },
            required: ["selector", "property", "value"],
          },
        },
      },
      required: ["changes"],
    },
  },
  {
    name: "set_gap_status",
    description: "Mark a gap as fixed or ignored (e.g. intentional difference).",
    input_schema: {
      type: "object",
      properties: { gapId: { type: "string" }, status: { type: "string", enum: ["open", "fixed", "ignored"] } },
      required: ["gapId", "status"],
    },
  },
];

export interface AgentContext {
  project: Project;
  scan: Scan | null;
}

function breakpointContext(ctx: AgentContext) {
  const all = getBreakpoints(ctx.project);
  const bp = findBreakpoint(ctx.project, ctx.scan?.breakpointId);
  return { all, bp, media: mediaFor(bp, all) };
}

export interface AgentResult {
  reply: string;
  changes: Change[];
  gapUpdates: { gapId: string; status: Gap["status"] }[];
  toolLog: string[];
}

function runAgentTool(name: string, input: Record<string, unknown>, ctx: AgentContext, result: AgentResult): unknown {
  const scan = ctx.scan;
  switch (name) {
    case "list_gaps": {
      if (!scan) return "No scan yet.";
      const status = (input.status as string) ?? "open";
      return scan.gaps
        .filter((g) => status === "all" || g.status === status)
        .filter((g) => !input.category || g.category === input.category)
        .filter((g) => !input.severity || g.severity === input.severity)
        .slice(0, 60)
        .map(compactGap);
    }
    case "inspect_element": {
      if (!scan) return "No scan yet.";
      const sel = input.selector as string | undefined;
      const text = (input.text as string | undefined)?.toLowerCase();
      const found = scan.domNodes.filter(
        (d) => (sel && (d.selector === sel || d.selector.endsWith(sel))) || (text && d.text?.toLowerCase().includes(text))
      );
      if (!found.length) return "No element found. Try list_gaps or a text query.";
      return {
        note: "Computed values come from the last scan, i.e. BEFORE the change set below was applied — that is expected.",
        elements: found.slice(0, 8).map((d) => {
          const parent = scan.domNodes.find((p) => p.id === d.parentId);
          const pending = [...ctx.project.changes, ...result.changes]
            .filter((c) => c.selector === d.selector)
            .map((c) => `${c.property}: ${c.value}${c.media ? ` @media ${c.media}` : ""}`);
          return { ...compactDom(d), changeSet: pending.length ? pending : undefined, parent: parent ? compactDom(parent) : undefined };
        }),
      };
    }
    case "inspect_design": {
      if (!scan) return "No scan yet.";
      const q = String(input.query ?? "").toLowerCase();
      return scan.designNodes
        .filter((n) => n.name.toLowerCase().includes(q) || n.text?.toLowerCase().includes(q))
        .slice(0, 8)
        .map((n) => ({ id: n.id, name: n.name, type: n.type, text: n.text, box: n.box, style: n.style }));
    }
    case "apply_css": {
      const list = (input.changes as { selector: string; property: string; value: string; gapId?: string; scope?: string }[]) ?? [];
      const { media } = breakpointContext(ctx);
      for (const c of list) {
        result.changes.push({
          id: newId(8), selector: c.selector, property: c.property, value: c.value, gapId: c.gapId,
          media: c.scope === "breakpoint" ? media : undefined,
          source: "ai", createdAt: new Date().toISOString(),
        });
        if (c.gapId) result.gapUpdates.push({ gapId: c.gapId, status: "fixed" });
        // Also resolve engine gaps that this exact change addresses.
        for (const g of ctx.scan?.gaps ?? []) {
          if (g.status === "open" && g.selector === c.selector && g.suggestions.some((s) => s.property === c.property)) {
            result.gapUpdates.push({ gapId: g.id, status: "fixed" });
          }
        }
      }
      return `Applied ${list.length} change(s) to the live preview.`;
    }
    case "set_gap_status": {
      result.gapUpdates.push({ gapId: String(input.gapId), status: input.status as Gap["status"] });
      return "ok";
    }
  }
  return `Unknown tool ${name}`;
}

export async function runAgent(
  ctx: AgentContext,
  history: { role: "user" | "assistant"; content: string }[],
  userMessage: string,
  selectedSelector?: string,
  opts: { maxSteps?: number; onTool?: (name: string, input: Record<string, unknown>) => void } = {}
): Promise<AgentResult> {
  const maxSteps = opts.maxSteps ?? 10;
  const result: AgentResult = { reply: "", changes: [], gapUpdates: [], toolLog: [] };
  const scan = ctx.scan;
  const currentChanges = ctx.project.changes
    .map((c) => `${c.media ? `@media ${c.media} ` : ""}${c.selector} { ${c.property}: ${c.value} }`)
    .join("\n");
  const system = `${DESIGN_EXPERT}

You are embedded in the DesignSync workbench, chatting with the developer of ${ctx.project.siteUrl}.
Use your tools to inspect the gaps, the live DOM and the design, then fix issues with apply_css.
Rules:
- Always inspect before changing. Use exact selectors returned by the tools.
- Prefer fixing the root cause (e.g. a parent's padding/gap) over nudging many children with translate.
- Batch related changes in one apply_css call. Link changes to gapIds when they fix a gap.
- Don't re-apply a value that is already in the change set.
- Final reply: at most 5 short bullets (what you changed and why), then one line on what's left, if anything.
  No speculation about tooling. Reply in the user's language.
${scan ? `Scan summary: ${scan.gaps.filter((g) => g.status === "open").length} open gaps, pixel mismatch ${scan.mismatchPercent}%.` : "No scan has been run yet."}
Breakpoints: ${getBreakpoints(ctx.project).map((b) => `${b.name} ${b.width}px`).join(", ")}. You are looking at the ${breakpointContext(ctx).bp.name} scan.
${getBreakpoints(ctx.project).length > 1 ? "The site is responsive. Sizes, spacing, positions and font sizes measured here are only valid at this width: use scope \"breakpoint\" for them. Use scope \"all\" only for width-independent values (colors, font families, font weights, border radii, copy)." : ""}
${selectedSelector ? `The user currently has this element selected in the visual editor: ${selectedSelector}` : ""}
Current change set (already applied):\n${currentChanges || "(empty)"}`;

  const messages: Anthropic.MessageParam[] = [
    ...history.slice(-12).map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: userMessage },
  ];

  for (let step = 0; step < maxSteps; step++) {
    const res = await anthropic().messages.create({
      model: config.anthropicModel(),
      max_tokens: 4000,
      system,
      tools: AGENT_TOOLS,
      messages,
    });
    messages.push({ role: "assistant", content: res.content });
    const toolUses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n");
    if (res.stop_reason !== "tool_use" || !toolUses.length) {
      result.reply = text;
      break;
    }
    const toolResults: Anthropic.ToolResultBlockParam[] = toolUses.map((t) => {
      result.toolLog.push(t.name);
      opts.onTool?.(t.name, (t.input ?? {}) as Record<string, unknown>);
      let out: unknown;
      try {
        out = runAgentTool(t.name, (t.input ?? {}) as Record<string, unknown>, ctx, result);
      } catch (e) {
        out = `Error: ${(e as Error).message}`;
      }
      return { type: "tool_result", tool_use_id: t.id, content: typeof out === "string" ? out : JSON.stringify(out) };
    });
    messages.push({ role: "user", content: toolResults });
    if (step === maxSteps - 1) result.reply = text || "I applied the changes above.";
  }
  return result;
}
