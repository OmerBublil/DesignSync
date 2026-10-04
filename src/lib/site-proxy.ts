// Reverse proxy that serves the website under test on its own port with the
// visual editor injected.
//
// The old approach — fetch the HTML and add <base href> — runs the page on
// DesignSync's origin under the path /api/proxy. Single-page apps read the
// URL: a Next.js app router boots with pathname "/api/proxy", its route data
// requests go cross-origin, and the page dies with "Application error: a
// client-side exception has occurred". Here every request (HTML, JS chunks,
// API routes, RSC fetches, the dev HMR socket) is forwarded to the real site,
// so the app sees its own paths; only HTML responses are touched, to inject
// the editor.
import http from "http";
import net from "net";
import { findBreakpoint } from "./breakpoints";
import { EDITOR_JS } from "./editor-script";
import { resolveSteps, stepsReplayScript } from "./steps";
import { getProject } from "./store";

const DS_PARAMS = ["__ds_project", "__ds_bp"] as const;
const COOKIE = "__designsync";
// Headers that would stop the page from loading in the workbench iframe or
// running the injected editor.
const DROP_RESPONSE = new Set(["content-security-policy", "content-security-policy-report-only", "x-frame-options", "content-length", "content-encoding", "transfer-encoding", "connection"]);

interface ProxyState { server: http.Server; port: number; target: URL }
const g = globalThis as unknown as { __dsSiteProxy?: Promise<ProxyState> };

export const proxyPort = () => Number(process.env.DESIGNSYNC_PROXY_PORT || 4322);

/** Builds the scripts/styles injected into every proxied HTML page. */
export async function editorInjection(projectId?: string | null, bpId?: string | null): Promise<string> {
  let out = `<script data-designsync>${EDITOR_JS}</script>`;
  if (!projectId) return out;
  const project = await getProject(projectId);
  if (!project) return out;
  // Replay the "steps before capture" so the preview shows the scanned state.
  const steps = resolveSteps(project, findBreakpoint(project, bpId));
  if (steps.length) out += `<script data-designsync-steps>${stepsReplayScript(steps)}</script>`;
  // Same scroll-effect flattening as the scan, so the preview lines up with the overlay.
  if (project.captureCss) {
    out = `<style data-designsync-capture>${project.captureCss.replace(/<\/style/gi, "<\\/style")}</style>` + out;
  }
  return out;
}

export function injectIntoHtml(html: string, injection: string): string {
  // CSP meta tags would block the injected editor script.
  html = html.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, "");
  return /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${injection}</body>`) : html + injection;
}

const readCookie = (header: string | undefined, name: string) =>
  header?.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

function upstreamHeaders(req: http.IncomingMessage, target: URL): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { ...req.headers, host: target.host, "accept-encoding": "identity" };
  // Apps (e.g. Next.js server actions) compare Origin with Host: present the target's.
  if (headers.origin) headers.origin = target.origin;
  if (typeof headers.referer === "string") {
    try {
      const r = new URL(headers.referer);
      headers.referer = target.origin + r.pathname + r.search;
    } catch { /* keep */ }
  }
  return headers;
}

async function handle(state: ProxyState, req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? "/", "http://proxy.local");
  // Which project's steps / capture CSS to inject: from the first URL, then a cookie.
  let session = readCookie(req.headers.cookie, COOKIE);
  const fromUrl = url.searchParams.get("__ds_project");
  const setCookie: string[] = [];
  if (fromUrl !== null) {
    session = `${fromUrl}:${url.searchParams.get("__ds_bp") ?? ""}`;
    setCookie.push(`${COOKIE}=${session}; Path=/; SameSite=Lax`);
  }
  for (const p of DS_PARAMS) url.searchParams.delete(p);
  const [projectId, bpId] = (session ?? "").split(":");

  const upstream = http.request(
    {
      protocol: "http:", hostname: state.target.hostname, port: state.target.port || 80,
      method: req.method, path: url.pathname + url.search, headers: upstreamHeaders(req, state.target),
    },
    async (up) => {
      const headers: http.OutgoingHttpHeaders = {};
      for (const [k, v] of Object.entries(up.headers)) if (v !== undefined && !DROP_RESPONSE.has(k)) headers[k] = v;
      // Keep redirects inside the proxy.
      if (typeof headers.location === "string" && headers.location.startsWith(state.target.origin)) {
        headers.location = headers.location.slice(state.target.origin.length) || "/";
      }
      if (setCookie.length) headers["set-cookie"] = [...([] as string[]).concat(headers["set-cookie"] ?? []), ...setCookie];

      const isHtml = String(up.headers["content-type"] ?? "").includes("text/html");
      if (!isHtml || req.method === "HEAD") {
        res.writeHead(up.statusCode ?? 502, headers);
        up.pipe(res);
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of up) chunks.push(c as Buffer);
      let html = injectIntoHtml(Buffer.concat(chunks).toString("utf8"), await editorInjection(projectId, bpId));
      // Hide the DesignSync params from the app's own URL handling (useSearchParams etc.).
      if (fromUrl !== null) {
        const clean = `<script>try{var u=new URL(location.href);${DS_PARAMS.map((p) => `u.searchParams.delete("${p}");`).join("")}history.replaceState(history.state,"",u.pathname+u.search+u.hash)}catch(e){}</script>`;
        html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + clean) : clean + html;
      }
      headers["cache-control"] = "no-store";
      res.writeHead(up.statusCode ?? 502, headers);
      res.end(html);
    }
  );
  upstream.on("error", (e) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><body style="font:14px system-ui;padding:40px;color:#334155"><h3>Preview unavailable</h3>` +
      `<p>Could not reach ${state.target.origin}: ${e.message.replace(/</g, "&lt;")}</p></body>`);
  });
  req.pipe(upstream);
}

/** WebSockets (e.g. the Next.js dev HMR socket) are tunnelled as-is. */
function tunnel(state: ProxyState, req: http.IncomingMessage, socket: net.Socket, head: Buffer) {
  const up = net.connect(Number(state.target.port || 80), state.target.hostname, () => {
    const headers = upstreamHeaders(req, state.target);
    const lines = [`${req.method} ${req.url} HTTP/1.1`, ...Object.entries(headers).flatMap(([k, v]) =>
      v === undefined ? [] : ([] as (string | number)[]).concat(v).map((x) => `${k}: ${x}`))];
    up.write(lines.join("\r\n") + "\r\n\r\n");
    if (head.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  const close = () => { socket.destroy(); up.destroy(); };
  up.on("error", close);
  socket.on("error", close);
}

/**
 * Starts (once) the proxy and points it at `target`'s origin. One site at a
 * time: the workbench shows one project, and switching re-targets it.
 */
export async function ensureSiteProxy(target: string): Promise<ProxyState> {
  const origin = new URL(target);
  if (origin.protocol !== "http:") throw new Error("The editor proxy supports http:// sites (local dev servers).");
  if (!g.__dsSiteProxy) {
    g.__dsSiteProxy = new Promise<ProxyState>((resolve, reject) => {
      const state = { port: proxyPort(), target: origin } as ProxyState;
      state.server = http.createServer((req, res) => void handle(state, req, res));
      state.server.on("upgrade", (req, socket, head) => tunnel(state, req, socket as net.Socket, head));
      state.server.once("error", (e) => { g.__dsSiteProxy = undefined; reject(e); });
      state.server.listen(state.port, () => resolve(state));
    });
  }
  const state = await g.__dsSiteProxy;
  state.target = new URL(origin.origin);
  return state;
}
