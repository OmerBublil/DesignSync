// Serves the target website through DesignSync with the visual editor
// injected. A <base href> keeps all relative assets loading from the
// original origin, so the page renders exactly like the real site.
import { EDITOR_JS } from "@/lib/editor-script";
import { findBreakpoint } from "@/lib/breakpoints";
import { resolveSteps, stepsReplayScript } from "@/lib/steps";
import { getProject } from "@/lib/store";

export async function GET(req: Request) {
  const target = new URL(req.url).searchParams.get("url");
  if (!target || !/^https?:\/\//i.test(target)) {
    return new Response("Missing or invalid ?url=", { status: 400 });
  }
  let res: Response;
  try {
    res = await fetch(target, {
      headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 DesignSync" },
      redirect: "follow",
    });
  } catch (e) {
    return new Response(errorPage(`Could not reach ${target}: ${(e as Error).message}`), {
      status: 502,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) {
    return new Response(res.body, { status: res.status, headers: { "content-type": type } });
  }
  const finalUrl = res.url || target;
  let html = await res.text();
  // CSP meta tags would block the injected editor script.
  html = html.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, "");
  const base = `<base href="${escapeAttr(finalUrl)}">`;
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}${base}`) : base + html;
  let script = `<script data-designsync>${EDITOR_JS}</script>`;
  // Replay the project's "steps before capture" so the editor shows the same state as the scan.
  const projectId = new URL(req.url).searchParams.get("project");
  if (projectId) {
    const project = await getProject(projectId);
    const steps = project ? resolveSteps(project, findBreakpoint(project, new URL(req.url).searchParams.get("bp"))) : [];
    if (steps.length) script += `<script data-designsync-steps>${stepsReplayScript(steps)}</script>`;
    // Same scroll-effect flattening as the scan, so the preview lines up with the overlay.
    if (project?.captureCss) {
      script = `<style data-designsync-capture>${project.captureCss.replace(/<\/style/gi, "<\\/style")}</style>` + script;
    }
  }
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${script}</body>`) : html + script;

  return new Response(html, {
    status: res.status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const errorPage = (msg: string) =>
  `<!doctype html><body style="font:14px system-ui;padding:40px;color:#334155"><h3>Preview unavailable</h3><p>${msg
    .replace(/</g, "&lt;")}</p></body>`;
