// Shared domain types for DesignSync.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Normalized visual style, shared by design (Figma) nodes and DOM nodes. */
export interface StyleSnapshot {
  color?: string; // rgba(...) text color
  backgroundColor?: string; // rgba(...)
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  lineHeight?: number; // px
  letterSpacing?: number; // px
  textAlign?: string;
  borderRadius?: number;
  borderColor?: string;
  borderWidth?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  gap?: number;
  opacity?: number;
}

export type DesignNodeType = "TEXT" | "FRAME" | "RECTANGLE" | "IMAGE" | "VECTOR" | "OTHER";

export interface DesignNode {
  id: string;
  name: string;
  type: DesignNodeType;
  box: Box;
  text?: string;
  style: StyleSnapshot;
  depth: number;
  parentId?: string;
  /** True when this node is visually meaningful (text, filled shape, image). */
  meaningful: boolean;
}

export interface DomNode {
  id: string; // data-ds-id assigned at capture
  selector: string;
  tag: string;
  classes: string[];
  box: Box;
  text?: string; // own (direct) text content
  /** Tight bounding box of the element's own text (via Range), if any. */
  textBox?: Box;
  style: StyleSnapshot;
  margin: { top: number; right: number; bottom: number; left: number };
  depth: number;
  parentId?: string;
  isImage: boolean;
}

export interface Match {
  designId: string;
  domId: string;
  score: number;
  /** "slot": a text layer paired by role and place, not by its words (content-agnostic projects). */
  method: "text" | "geometry" | "ai" | "slot";
}

export type GapCategory =
  | "position"
  | "size"
  | "color"
  | "typography"
  | "spacing"
  | "radius"
  | "missing"
  | "other";

export type Severity = "high" | "medium" | "low";

export interface CssSuggestion {
  property: string; // CSS property, kebab-case
  value: string;
}

export interface Gap {
  id: string;
  category: GapCategory;
  property: string; // human-facing property name, e.g. "font-size"
  expected: string;
  actual: string;
  delta?: number;
  severity: Severity;
  designNodeId?: string;
  designNodeName?: string;
  domNodeId?: string;
  selector?: string;
  label: string; // short human label of the element ("Hero title")
  suggestions: CssSuggestion[];
  explanation?: string;
  source: "engine" | "ai";
  status: "open" | "fixed" | "ignored";
}

export interface Change {
  id: string;
  selector: string;
  property: string; // CSS property, kebab-case
  value: string;
  previous?: string;
  source: "visual" | "ai" | "gap" | "manual";
  gapId?: string;
  /** Optional media query condition, e.g. "(max-width: 612px)", when scoped to one breakpoint. */
  media?: string;
  createdAt: string;
}

export interface FigmaRef {
  fileKey: string;
  nodeId: string;
  url: string;
}

export interface RepoRef {
  owner: string;
  repo: string;
  baseBranch: string;
}

export type DesignSource = "figma" | "image" | "figma-json";

/**
 * One interaction run before capture (see lib/steps.ts). Selectors are CSS.
 * - click / hover: element (nth match, default first)
 * - fill: set a field's value; press: a key (optionally on an element)
 * - waitFor: wait until visible; wait: milliseconds; scrollTo: bring into view
 */
export type CaptureStep =
  | { click: string; nth?: number }
  | { hover: string; nth?: number }
  | { fill: string; value: string }
  | { press: string; on?: string }
  | { waitFor: string; timeout?: number }
  | { wait: number }
  | { scrollTo: string };

/** "page": full scrolling page (default). "viewport": one screen — for popups and overlays. */
export type CaptureArea = "page" | "viewport";

/** A responsive breakpoint: one viewport width compared against one design frame. */
export interface Breakpoint {
  id: string; // "desktop" | "tablet" | "mobile" | custom
  name: string;
  width: number;
  /** Figma frame for this breakpoint (Figma projects). Desktop falls back to project.figma. */
  figmaNodeId?: string;
  /**
   * Screen height the design was drawn for (e.g. 812 for a 375×812 mobile frame
   * whose content scrolls). The live page is captured with this viewport height
   * so `100vh` sections match the design. Defaults to project.viewport.height.
   */
  height?: number;
  /** Steps for this breakpoint only; replaces Project.steps (mobile and desktop UIs differ). */
  steps?: CaptureStep[];
}

/** Lightweight record of a scan, kept on the project for history charts. */
export interface ScanSummary {
  scanId: string;
  breakpointId: string;
  createdAt: string;
  score: number;
  open: number;
  total: number;
  mismatchPercent: number;
  withChanges: boolean;
}

export interface Project {
  id: string;
  name: string;
  siteUrl: string;
  viewport: { width: number; height: number };
  designSource: DesignSource;
  figma?: FigmaRef;
  repo?: RepoRef;
  changes: Change[];
  lastScanId?: string;
  breakpoints?: Breakpoint[];
  /** Interactions that bring the page into the state the design shows. */
  steps?: CaptureStep[];
  captureArea?: CaptureArea;
  /**
   * CSS applied while capturing (and in the preview) to flatten scroll effects a
   * static design frame can't show — sticky parallax images, scroll-linked
   * headers. Not part of the change set and never shipped in a PR.
   */
  captureCss?: string;
  /**
   * Compare design, not content: copy and photos come from a CMS and are
   * allowed to differ. Text layers are paired by role and position instead of
   * by their words, copy changes aren't reported, and text / image areas are
   * left out of the pixel diff. Typography, sizes, spacing and colors still are.
   */
  ignoreContent?: boolean;
  lastScanByBreakpoint?: Record<string, string>;
  scanHistory?: ScanSummary[];
  pullRequests: { url: string; number: number; createdAt: string }[];
  /** Watches the Figma file and runs scan → fix → PR when the design changes (lib/autopilot.ts). */
  autopilot?: AutopilotSettings;
  /** Comments DesignSync posted on the Figma file, keyed by `${breakpointId}:${designNodeId}`. */
  figmaComments?: Record<string, FigmaCommentThread>;
  createdAt: string;
  updatedAt: string;
}

export interface AiReview {
  summary: string;
  score: number; // 0-100 design fidelity estimate
  createdAt: string;
}

export interface Scan {
  id: string;
  projectId: string;
  createdAt: string;
  viewport: { width: number; height: number };
  breakpointId: string;
  /** Deterministic fidelity score (0-100) computed by the engine. */
  score: number;
  withChanges?: boolean;
  designSize: { width: number; height: number };
  siteSize: { width: number; height: number };
  designNodes: DesignNode[];
  domNodes: DomNode[];
  matches: Match[];
  gaps: Gap[];
  mismatchPercent: number;
  /** Design sections and where they landed on the live page (full-page scans). */
  sections?: { name: string; designTop: number; designHeight: number; liveTop: number | null; liveHeight: number | null; selector?: string }[];
  /** True when the pixel diff compared section-aligned images (site-aligned.png). */
  aligned?: boolean;
  review?: AiReview;
  warnings: string[];
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  changes?: Change[];
  createdAt: string;
}

/** A saved version in a Figma file's history. */
export interface FigmaVersion {
  id: string;
  label?: string;
  description?: string;
  user?: string;
  createdAt: string;
}

export interface AutopilotSettings {
  enabled: boolean;
  /** Only react to named versions ("Save to version history"), not autosaves. */
  namedOnly: boolean;
  /** Open a pull request when the run produced changes and a repo is connected. */
  openPr: boolean;
  /** Post the gaps left after fixing as comments on the Figma layers. */
  postComments: boolean;
  /** Seconds between checks of the Figma file's version history. */
  intervalSec: number;
  /** Newest version already handled; a different one triggers a run. */
  lastVersionId?: string;
  lastCheckedAt?: string;
  lastError?: string;
}

export interface AutopilotRun {
  id: string;
  projectId: string;
  trigger: "poll" | "webhook" | "manual";
  version?: FigmaVersion;
  status: "running" | "done" | "error";
  startedAt: string;
  finishedAt?: string;
  log: { at: string; message: string }[];
  results: { breakpointId: string; name: string; before: number; after: number; open: number; scanId: string }[];
  changesAdded: number;
  pr?: { url: string; number: number };
  comments?: CommentSyncResult;
  error?: string;
}

/** One layer's comment thread on Figma. */
export interface FigmaCommentThread {
  commentId: string;
  breakpointId: string;
  nodeId: string;
  /** The gaps the thread last described; a different set gets a reply. */
  signature: string;
  resolved?: boolean;
  postedAt: string;
}

export interface CommentSyncResult { posted: number; updated: number; resolved: number; unchanged: number }
