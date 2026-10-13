// Tiny file-based persistence layer. Everything lives under ./data so the
// project runs with zero setup (no database server needed).
import { promises as fs } from "fs";
import path from "path";
import { nanoid } from "nanoid";
import type { AutopilotRun, ChatMessage, Project, Scan } from "./types";

export const DATA_DIR = process.env.DESIGNSYNC_DATA_DIR || path.join(process.cwd(), "data");

const projectsDir = () => path.join(DATA_DIR, "projects");
const scansDir = () => path.join(DATA_DIR, "scans");

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJson(file: string, data: unknown) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${nanoid(6)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, file);
}

export const newId = (size = 10) => nanoid(size);

// ---------- Projects ----------

export async function listProjects(): Promise<Project[]> {
  await ensureDir(projectsDir());
  const files = await fs.readdir(projectsDir());
  const projects = await Promise.all(
    files.filter((f) => f.endsWith(".json")).map((f) => readJson<Project>(path.join(projectsDir(), f)))
  );
  return projects
    .filter((p): p is Project => !!p)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getProject(id: string): Promise<Project | null> {
  if (!/^[\w-]+$/.test(id)) return null;
  return readJson<Project>(path.join(projectsDir(), `${id}.json`));
}

export async function saveProject(project: Project): Promise<Project> {
  project.updatedAt = new Date().toISOString();
  await writeJson(path.join(projectsDir(), `${project.id}.json`), project);
  return project;
}

export async function updateProject(id: string, fn: (p: Project) => void | Promise<void>) {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found");
  await fn(p);
  return saveProject(p);
}

export async function deleteProject(id: string) {
  await fs.rm(path.join(projectsDir(), `${id}.json`), { force: true });
}

// ---------- Scans ----------

export const scanDir = (scanId: string) => path.join(scansDir(), scanId);

export async function getScan(id: string): Promise<Scan | null> {
  if (!/^[\w-]+$/.test(id)) return null;
  return readJson<Scan>(path.join(scanDir(id), "scan.json"));
}

export async function saveScan(scan: Scan) {
  await writeJson(path.join(scanDir(scan.id), "scan.json"), scan);
  return scan;
}

export async function saveScanFile(scanId: string, name: string, data: Buffer) {
  await ensureDir(scanDir(scanId));
  await fs.writeFile(path.join(scanDir(scanId), name), data);
}

export async function readScanFile(scanId: string, name: string): Promise<Buffer | null> {
  if (!/^[\w-]+$/.test(scanId) || !/^[\w.-]+$/.test(name)) return null;
  try {
    return await fs.readFile(path.join(scanDir(scanId), name));
  } catch {
    return null;
  }
}

// ---------- Chat history ----------

const chatFile = (projectId: string) => path.join(DATA_DIR, "chats", `${projectId}.json`);

export async function getChat(projectId: string): Promise<ChatMessage[]> {
  return (await readJson<ChatMessage[]>(chatFile(projectId))) ?? [];
}

export async function saveChat(projectId: string, messages: ChatMessage[]) {
  await writeJson(chatFile(projectId), messages);
}

// ---------- Autopilot runs (newest first) ----------

const runsFile = (projectId: string) => path.join(DATA_DIR, "autopilot", `${projectId}.json`);

export async function getAutopilotRuns(projectId: string): Promise<AutopilotRun[]> {
  if (!/^[\w-]+$/.test(projectId)) return [];
  return (await readJson<AutopilotRun[]>(runsFile(projectId))) ?? [];
}

export async function saveAutopilotRun(run: AutopilotRun) {
  const runs = (await getAutopilotRuns(run.projectId)).filter((r) => r.id !== run.id);
  await writeJson(runsFile(run.projectId), [run, ...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 20));
}

// ---------- Project design assets (uploaded PNG / Figma JSON) ----------

const assetDir = (projectId: string) => path.join(DATA_DIR, "assets", projectId);

export async function saveAsset(projectId: string, name: string, data: Buffer) {
  await ensureDir(assetDir(projectId));
  await fs.writeFile(path.join(assetDir(projectId), name), data);
}

export async function readAsset(projectId: string, name: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(path.join(assetDir(projectId), name));
  } catch {
    return null;
  }
}

/** Adds changes to a project, replacing earlier values for the same selector+property. */
export function upsertChanges(project: Project, changes: Project["changes"]) {
  for (const c of changes) {
    const i = project.changes.findIndex(
      (x) => x.selector === c.selector && x.property === c.property && (x.media ?? "") === (c.media ?? "")
    );
    if (i >= 0) project.changes[i] = { ...c, previous: project.changes[i].previous ?? project.changes[i].value };
    else project.changes.push(c);
  }
}
