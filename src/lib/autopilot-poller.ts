// Background loop, started once per server from src/instrumentation.ts, that
// checks every project with autopilot enabled at that project's own interval.
import { checkForDesignUpdate } from "./autopilot";
import { listProjects } from "./store";

const TICK_MS = 15_000;

const g = globalThis as unknown as { __dsAutopilotPoller?: ReturnType<typeof setInterval> };
let busy = false;

export function startAutopilotPoller() {
  if (g.__dsAutopilotPoller) return;
  g.__dsAutopilotPoller = setInterval(() => void tick(), TICK_MS);
  g.__dsAutopilotPoller.unref?.();
  console.log("[autopilot] watching Figma files for new versions");
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    for (const p of await listProjects()) {
      const a = p.autopilot;
      if (!a?.enabled) continue;
      const due = !a.lastCheckedAt || Date.now() - Date.parse(a.lastCheckedAt) >= a.intervalSec * 1000;
      if (due) await checkForDesignUpdate(p.id, "poll");
    }
  } catch (e) {
    console.error("[autopilot]", e);
  } finally {
    busy = false;
  }
}
