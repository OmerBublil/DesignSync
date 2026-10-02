// Events streamed by the autofix endpoint (client-safe).
import type { Change, Scan } from "./types";

export type AutofixEvent =
  | { type: "phase"; phase: "baseline" | "ai" | "rules" | "verify"; message: string }
  | { type: "tool"; name: string; detail?: string }
  | { type: "baseline"; score: number; open: number; scanId: string }
  | { type: "applied"; source: "ai" | "rules"; count: number; reply?: string }
  | { type: "done"; before: { score: number; open: number; mismatch: number }; after: { score: number; open: number; mismatch: number }; scan: Scan; changes: Change[] }
  | { type: "error"; error: string };
