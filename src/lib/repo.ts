import type { RepoRef } from "./types";

/** Accepts "owner/repo" or a GitHub URL. */
export function parseRepo(repo?: string, baseBranch?: string): RepoRef | undefined {
  if (!repo?.trim()) return undefined;
  const m = repo.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").match(/^([\w.-]+)\/([\w.-]+)/);
  if (!m) throw new Error('Repository must look like "owner/repo" or a GitHub URL');
  return { owner: m[1], repo: m[2], baseBranch: baseBranch?.trim() || "main" };
}
