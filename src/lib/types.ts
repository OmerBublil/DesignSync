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
  method: "text" | "geometry" | "ai";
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

/** A responsive breakpoint: one viewport width compared against one design frame. */
export interface Breakpoint {
  id: string; // "desktop" | "tablet" | "mobile" | custom
  name: string;
  width: number;
  /** Figma frame for this breakpoint (Figma projects). Desktop falls back to project.figma. */
  figmaNodeId?: string;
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
  lastScanByBreakpoint?: Record<string, string>;
  scanHistory?: ScanSummary[];
  pullRequests: { url: string; number: number; createdAt: string }[];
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
  review?: AiReview;
  warnings: string[];
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  changes?: Change[];
  createdAt: string;
}
