"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Frame as Figma, FolderGit2, Globe, Image as ImageIcon, Plus, Sparkles, Trash2, Wand2, X } from "lucide-react";
import { api, type Health } from "@/lib/client";
import type { DesignSource, Project } from "@/lib/types";
import { Badge, Button, cx, Logo } from "./ui";

export default function Home() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  useEffect(() => {
    api.projects().then(setProjects).catch(() => setProjects([]));
    api.health().then(setHealth).catch(() => {});
  }, []);

  const startDemo = async () => {
    setDemoLoading(true);
    try {
      const p = await api.createDemo();
      router.push(`/projects/${p.id}?autoscan=1`);
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <div className="min-h-full bg-[radial-gradient(1200px_600px_at_70%_-10%,#7c3aed22,transparent)]">
      <header className="mx-auto max-w-6xl px-6 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Logo />
          <span className="font-semibold tracking-tight">DesignSync</span>
        </div>
        {health && (
          <div className="flex items-center gap-1.5">
            <Status ok={health.anthropic} label="Claude" />
            <Status ok={health.figma} label="Figma" />
            <Status ok={health.github} label="GitHub" />
          </div>
        )}
      </header>

      <section className="mx-auto max-w-6xl px-6 pt-14 pb-12">
        <Badge className="mb-5 !text-violet-300 !border-violet-500/30 !bg-violet-500/10">
          <Sparkles className="size-3" /> Design QA powered by Claude
        </Badge>
        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight max-w-3xl leading-[1.08]">
          Make the live site match the design. <span className="text-muted">Pixel for pixel.</span>
        </h1>
        <p className="mt-5 text-muted max-w-2xl leading-relaxed">
          DesignSync compares your website with the Figma design, finds every gap in layout, spacing, typography and color, and
          helps you close them by dragging on the page or by asking an AI agent. The result ships as a pull request.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button variant="primary" onClick={() => setShowNew(true)}>
            <Plus className="size-4" /> New project
          </Button>
          <Button onClick={startDemo} loading={demoLoading}>
            <Wand2 className="size-4" /> Try the demo
          </Button>
        </div>

        <div className="mt-12 grid sm:grid-cols-3 gap-3">
          {[
            { icon: <Figma className="size-4" />, t: "1 · Compare", d: "Figma frame vs. live DOM, matched element by element plus a pixel diff." },
            { icon: <Sparkles className="size-4" />, t: "2 · Understand", d: "A prioritised gap list that Claude reviews, explains and extends." },
            { icon: <FolderGit2 className="size-4" />, t: "3 · Fix & ship", d: "Drag, resize or chat to fix, then open a GitHub PR with real code edits." },
          ].map((s) => (
            <div key={s.t} className="rounded-xl border border-line bg-panel/60 p-4">
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className="text-violet-300">{s.icon}</span>
                {s.t}
              </div>
              <p className="mt-1.5 text-xs text-muted leading-relaxed">{s.d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-20">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-medium text-muted">Projects</h2>
        </div>
        {projects === null ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-32 rounded-xl border border-line bg-panel ds-pulse" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line p-10 text-center text-sm text-muted">
            No projects yet. Create one, or start with the demo to see DesignSync in action.
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {projects.map((p) => (
              <ProjectCard
                key={p.id}
                project={p}
                onDelete={async () => {
                  if (!confirm(`Delete "${p.name}"?`)) return;
                  await api.deleteProject(p.id);
                  setProjects((ps) => ps?.filter((x) => x.id !== p.id) ?? null);
                }}
              />
            ))}
          </div>
        )}
      </section>

      {showNew && <NewProjectDialog onClose={() => setShowNew(false)} onCreated={(p) => router.push(`/projects/${p.id}`)} />}
    </div>
  );
}

function Status({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      title={ok ? `${label} connected` : `${label} not configured — see .env.local`}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px]",
        ok ? "border-emerald-500/30 text-emerald-300 bg-emerald-500/5" : "border-line text-muted"
      )}
    >
      <span className={cx("size-1.5 rounded-full", ok ? "bg-emerald-400" : "bg-zinc-600")} />
      {label}
    </span>
  );
}

function ProjectCard({ project: p, onDelete }: { project: Project; onDelete: () => void }) {
  const host = (() => {
    try {
      return new URL(p.siteUrl).host;
    } catch {
      return p.siteUrl;
    }
  })();
  return (
    <div className="group relative rounded-xl border border-line bg-panel hover:border-violet-500/40 transition-colors">
      <Link href={`/projects/${p.id}`} className="block p-4">
        <div className="flex items-center gap-2">
          <div className="size-8 rounded-lg bg-panel-2 border border-line grid place-items-center text-violet-300">
            {p.designSource === "image" ? <ImageIcon className="size-4" /> : <Figma className="size-4" />}
          </div>
          <div className="min-w-0">
            <div className="font-medium truncate">{p.name}</div>
            <div className="text-xs text-muted truncate flex items-center gap-1">
              <Globe className="size-3" /> {host}
            </div>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-1.5 flex-wrap">
          <Badge>{p.changes.length} changes</Badge>
          {p.repo && (
            <Badge>
              <FolderGit2 className="size-3" /> {p.repo.owner}/{p.repo.repo}
            </Badge>
          )}
          {p.pullRequests.length > 0 && <Badge>{p.pullRequests.length} PR</Badge>}
        </div>
        <div className="mt-3 text-[11px] text-muted flex items-center justify-between">
          <span>Updated {new Date(p.updatedAt).toLocaleString()}</span>
          <ArrowRight className="size-3.5 opacity-0 group-hover:opacity-100 transition-opacity" />
        </div>
      </Link>
      <button
        onClick={onDelete}
        className="absolute top-3 right-3 p-1.5 rounded-md text-muted opacity-0 group-hover:opacity-100 hover:text-rose-300 hover:bg-white/5"
        aria-label="Delete project"
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );
}

function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Project) => void }) {
  const [source, setSource] = useState<DesignSource>("figma");
  const [form, setForm] = useState({ name: "", siteUrl: "", figmaUrl: "", repo: "", baseBranch: "main" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const p = await api.createProject({ ...form, designSource: source });
      onCreated(p);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const sources: { id: DesignSource; label: string; hint: string }[] = [
    { id: "figma", label: "Figma link", hint: "Exact values via the Figma API" },
    { id: "image", label: "Image", hint: "PNG mockup, read by Claude Vision" },
    { id: "figma-json", label: "Figma export", hint: "Offline JSON + PNG export" },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm grid place-items-center p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-line bg-panel shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 h-14 border-b border-line">
          <div className="font-medium">New project</div>
          <button type="button" onClick={onClose} className="p-1 text-muted hover:text-ink">
            <X className="size-4" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <Field label="Project name">
            <input required value={form.name} onChange={set("name")} placeholder="Marketing site" className={inputCls} />
          </Field>
          <Field label="Live site URL" hint="Production, staging or http://localhost:3001">
            <input required type="url" value={form.siteUrl} onChange={set("siteUrl")} placeholder="https://example.com" className={inputCls} />
          </Field>
          <Field label="Target design">
            <div className="grid grid-cols-3 gap-2">
              {sources.map((s) => (
                <button
                  type="button"
                  key={s.id}
                  onClick={() => setSource(s.id)}
                  className={cx(
                    "rounded-lg border p-2.5 text-left transition-colors",
                    source === s.id ? "border-violet-500/60 bg-violet-500/10" : "border-line hover:border-[#3a3a48]"
                  )}
                >
                  <div className="text-xs font-medium">{s.label}</div>
                  <div className="text-[10.5px] text-muted mt-0.5 leading-snug">{s.hint}</div>
                </button>
              ))}
            </div>
          </Field>
          {source === "figma" && (
            <Field label="Figma frame link" hint="Right-click a frame → Copy/Paste as → Copy link to selection">
              <input required value={form.figmaUrl} onChange={set("figmaUrl")} placeholder="https://www.figma.com/design/…?node-id=1-2" className={inputCls} />
            </Field>
          )}
          {source !== "figma" && (
            <p className="text-xs text-muted">You will upload the design files from the workbench before the first scan.</p>
          )}
          <div className="grid grid-cols-[1fr_120px] gap-2">
            <Field label="GitHub repository (optional)" hint="Used to open pull requests with the fixes">
              <input value={form.repo} onChange={set("repo")} placeholder="owner/repo" className={inputCls} />
            </Field>
            <Field label="Base branch">
              <input value={form.baseBranch} onChange={set("baseBranch")} className={inputCls} />
            </Field>
          </div>
          {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5">{error}</div>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-line">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Create project
          </Button>
        </div>
      </form>
    </div>
  );
}

export const inputCls =
  "w-full h-9 rounded-lg bg-bg border border-line px-3 text-sm placeholder:text-zinc-600 outline-none focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/15";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <div className="text-xs font-medium mb-1.5">{label}</div>
      {children}
      {hint && <div className="text-[11px] text-muted mt-1">{hint}</div>}
    </label>
  );
}
