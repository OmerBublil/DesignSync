// Turns the project's change set into real source-code edits and opens a
// GitHub pull request. Claude acts as an agent over the repository: it
// searches for the code that styles each changed element, edits it in the
// idiom of the codebase (CSS modules, Tailwind classes, design tokens...)
// and we commit the result to a new branch.
import Anthropic from "@anthropic-ai/sdk";
import { Octokit } from "@octokit/rest";
import { anthropic, DESIGN_EXPERT } from "./claude";
import { config, ConfigError } from "./config";
import { changesToCss } from "./diff";
import type { Project, Scan } from "./types";

const SOURCE_EXT = /\.(css|scss|sass|less|pcss|tsx|jsx|ts|js|mjs|vue|svelte|astro|html|json)$/i;
const SKIP_DIR = /(^|\/)(node_modules|dist|build|out|\.next|\.nuxt|\.git|coverage|vendor|public\/build)(\/|$)/;
const MAX_FILES = 500;
const MAX_SIZE = 150_000;

interface RepoFile { path: string; sha: string; size: number }

export interface PrProgress { (msg: string): void }

export interface PrResult {
  url: string;
  number: number;
  branch: string;
  files: string[];
  summary: string;
}

export async function createDesignFixPr(
  project: Project, scan: Scan | null, log: PrProgress = () => {},
  /** Markdown shown at the top of the PR body, e.g. what triggered an autopilot run. */
  opts: { context?: string } = {}
): Promise<PrResult> {
  const token = config.githubToken();
  if (!token) throw new ConfigError("GitHub", "GITHUB_TOKEN");
  if (!project.repo) throw new Error("Connect a GitHub repository to this project first.");
  if (!project.changes.length) throw new Error("The change set is empty — fix something first.");
  const { owner, repo, baseBranch } = project.repo;
  const gh = new Octokit({ auth: token });

  log(`Reading ${owner}/${repo}@${baseBranch}…`);
  const ref = await gh.git.getRef({ owner, repo, ref: `heads/${baseBranch}` });
  const baseSha = ref.data.object.sha;
  const baseCommit = await gh.git.getCommit({ owner, repo, commit_sha: baseSha });
  const tree = await gh.git.getTree({ owner, repo, tree_sha: baseCommit.data.tree.sha, recursive: "true" });
  const files: RepoFile[] = tree.data.tree
    .filter((t) => t.type === "blob" && t.path && SOURCE_EXT.test(t.path) && !SKIP_DIR.test(t.path))
    .filter((t) => (t.size ?? 0) < MAX_SIZE && !/package-lock|yarn\.lock|pnpm-lock/.test(t.path!))
    .slice(0, MAX_FILES)
    .map((t) => ({ path: t.path!, sha: t.sha!, size: t.size ?? 0 }));

  // Lazy content cache + edited versions.
  const original = new Map<string, string>();
  const edited = new Map<string, string>();
  const load = async (path: string): Promise<string | null> => {
    if (edited.has(path)) return edited.get(path)!;
    if (original.has(path)) return original.get(path)!;
    const f = files.find((x) => x.path === path);
    if (!f) return null;
    const blob = await gh.git.getBlob({ owner, repo, file_sha: f.sha });
    const text = Buffer.from(blob.data.content, "base64").toString("utf8");
    original.set(path, text);
    return text;
  };
  const loadAll = async () => {
    const pending = files.filter((f) => !original.has(f.path) && f.path.match(/\.(css|scss|sass|less|pcss|tsx|jsx|vue|svelte|astro|html|ts|js)$/));
    for (let i = 0; i < pending.length; i += 10) await Promise.all(pending.slice(i, i + 10).map((f) => load(f.path)));
  };

  // Element context for each change (classes / text help locate the source).
  const ctxFor = (selector: string) => {
    const d = scan?.domNodes.find((n) => n.selector === selector);
    return d ? { tag: d.tag, classes: d.classes, text: d.text?.slice(0, 60) } : undefined;
  };
  const changeList = project.changes.map((c) => ({
    selector: c.selector, property: c.property, value: c.value, previous: c.previous, element: ctxFor(c.selector),
    media: c.media,
  }));

  const tools: Anthropic.Tool[] = [
    {
      name: "list_files",
      description: "List repository source files, optionally filtered by a substring of the path.",
      input_schema: { type: "object", properties: { filter: { type: "string" } } },
    },
    {
      name: "search",
      description: "Search all source files for a string (case-insensitive). Returns path:line matches.",
      input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
    {
      name: "read_file",
      description: "Read a file with line numbers.",
      input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    },
    {
      name: "edit_file",
      description: "Replace an exact, unique snippet in a file.",
      input_schema: {
        type: "object",
        properties: { path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" } },
        required: ["path", "old_string", "new_string"],
      },
    },
    {
      name: "create_file",
      description: "Create a new file (only if no existing file is a good place for the change).",
      input_schema: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
    },
    {
      name: "finish",
      description: "Call when all changes are implemented.",
      input_schema: {
        type: "object",
        properties: {
          title: { type: "string", description: "PR title, conventional-commit style" },
          summary: { type: "string", description: "Markdown: what was changed and where, and any change you could not map" },
        },
        required: ["title", "summary"],
      },
    },
  ];

  let finished: { title: string; summary: string } | null = null;
  const exec = async (name: string, input: Record<string, string>): Promise<string> => {
    switch (name) {
      case "list_files":
        return files.filter((f) => !input.filter || f.path.includes(input.filter)).map((f) => f.path).slice(0, 300).join("\n");
      case "search": {
        await loadAll();
        const q = input.query.toLowerCase();
        const hits: string[] = [];
        for (const f of files) {
          const text = edited.get(f.path) ?? original.get(f.path);
          if (!text) continue;
          text.split("\n").forEach((line, i) => {
            if (hits.length < 60 && line.toLowerCase().includes(q)) hits.push(`${f.path}:${i + 1}: ${line.trim().slice(0, 160)}`);
          });
        }
        return hits.join("\n") || "No matches.";
      }
      case "read_file": {
        const text = await load(input.path);
        if (text === null) return "File not found.";
        return text.split("\n").map((l, i) => `${String(i + 1).padStart(4)}| ${l}`).join("\n").slice(0, 60000);
      }
      case "edit_file": {
        const text = await load(input.path);
        if (text === null) return "File not found.";
        const count = text.split(input.old_string).length - 1;
        if (count !== 1) return `old_string must match exactly once (found ${count}). Include more context.`;
        edited.set(input.path, text.replace(input.old_string, input.new_string));
        log(`Edited ${input.path}`);
        return "ok";
      }
      case "create_file": {
        if (files.some((f) => f.path === input.path)) return "File exists — use edit_file.";
        edited.set(input.path, input.content);
        files.push({ path: input.path, sha: "", size: input.content.length });
        log(`Created ${input.path}`);
        return "ok";
      }
      case "finish":
        finished = { title: input.title, summary: input.summary };
        return "ok";
    }
    return "Unknown tool";
  };

  const system = `${DESIGN_EXPERT}

You are now implementing design fixes in the source code of ${owner}/${repo}.
The developer validated these CSS changes visually in DesignSync on ${project.siteUrl}.
Each change targets a live DOM selector; your job is to find the code that produces that element/style and edit it
idiomatically:
- Plain CSS/SCSS/CSS modules: edit the existing rule for the element's classes. If several changes share the same value
  that comes from a variable/token (e.g. a brand color), update the token instead of each usage.
- Tailwind: replace utility classes in the JSX/HTML (e.g. text-5xl → text-[56px], rounded-md → rounded-xl) or update tailwind config tokens.
- Changes with a "media" field only apply inside that media query (one responsive breakpoint): put them in the matching
  existing media query / responsive variant (e.g. Tailwind sm:/md: prefixes) instead of changing every screen size.
- "translate" changes are visual nudges: convert them into the real cause (margin, padding, gap, alignment) when you can tell it,
  otherwise apply translate on the element's rule.
- Never rewrite whole files; keep edits minimal. Do not touch lock files or build output.
- When done call finish with a clear summary listing each change and the file it went to, plus anything you could not map.`;

  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content: `Change set (JSON):\n${JSON.stringify(changeList, null, 1)}\n\nEquivalent CSS:\n${changesToCss(project.changes)}\n\nRepository has ${files.length} source files. Start by exploring.`,
    },
  ];

  log("Claude is mapping the changes to source files…");
  for (let step = 0; step < 40 && !finished; step++) {
    const res = await anthropic().messages.create({
      model: config.anthropicModel(),
      max_tokens: 8000,
      system,
      tools,
      messages,
    });
    messages.push({ role: "assistant", content: res.content });
    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (!uses.length) {
      messages.push({ role: "user", content: "Continue, and call finish when done." });
      continue;
    }
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const u of uses) {
      const out = await exec(u.name, (u.input ?? {}) as Record<string, string>).catch((e) => `Error: ${e.message}`);
      results.push({ type: "tool_result", tool_use_id: u.id, content: out });
    }
    messages.push({ role: "user", content: results });
  }

  const changed = [...edited.entries()].filter(([p, t]) => original.get(p) !== t);
  if (!changed.length) throw new Error("Claude could not map any change to the source code.");
  const result = finished as { title: string; summary: string } | null;
  const title = result?.title ?? "fix(design): align implementation with Figma";
  const summary = result?.summary ?? "Design fixes generated by DesignSync.";

  // ---- Commit to a new branch and open the PR ----
  const branch = `designsync/fix-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 7)}`;
  log(`Committing ${changed.length} file(s) to ${branch}…`);
  const newTree = await gh.git.createTree({
    owner, repo, base_tree: baseCommit.data.tree.sha,
    tree: changed.map(([path, content]) => ({ path, mode: "100644" as const, type: "blob" as const, content })),
  });
  const commit = await gh.git.createCommit({
    owner, repo, message: `${title}\n\nGenerated with DesignSync from ${project.changes.length} validated design change(s).`,
    tree: newTree.data.sha, parents: [baseSha],
  });
  await gh.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: commit.data.sha });

  const open = scan?.gaps.filter((g) => g.status === "open").length;
  const table = project.changes
    .map((c) => `| \`${c.selector.length > 60 ? "…" + c.selector.slice(-60) : c.selector}\`${c.media ? ` <sub>@media ${c.media}</sub>` : ""} | \`${c.property}\` | \`${c.previous ?? "—"}\` → \`${c.value}\` | ${c.source} |`)
    .join("\n");
  const body = `## 🎨 Design fixes from DesignSync
${opts.context ? `\n${opts.context}\n` : ""}
${summary}

### Validated changes
| Element | Property | Change | Source |
|---|---|---|---|
${table}

${scan ? `**Scan:** ${scan.gaps.length} gaps detected, ${open} still open · pixel mismatch ${scan.mismatchPercent}%${scan.review ? ` · AI fidelity score ${scan.review.score}/100` : ""}` : ""}

<sub>Generated by DesignSync — design-to-code QA powered by Claude.</sub>`;
  const pr = await gh.pulls.create({ owner, repo, head: branch, base: baseBranch, title, body });
  log("Pull request opened.");
  return { url: pr.data.html_url, number: pr.data.number, branch, files: changed.map(([p]) => p), summary };
}
