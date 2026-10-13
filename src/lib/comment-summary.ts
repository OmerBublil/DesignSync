// Client-safe summary of a Figma comment sync.
import type { CommentSyncResult } from "./types";

export const describeSync = (r: CommentSyncResult) =>
  [r.posted && `${r.posted} new`, r.updated && `${r.updated} updated`, r.resolved && `${r.resolved} marked fixed`]
    .filter(Boolean).join(", ") || "nothing new";
