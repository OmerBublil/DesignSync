// Opens the website under test in the visual editor.
//
// http:// sites (local dev servers) go through the reverse proxy in
// lib/site-proxy.ts on its own port, so single-page apps see their real paths
// and every asset and API call reaches the real server. Other sites fall back
// to fetching the HTML and adding a <base href> — fine for static pages.
import { ensureSiteProxy, editorInjection, injectIntoHtml } from "@/lib/site-proxy";

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const target = params.get("url");
  if (!target || !/^https?:\/\//i.test(target)) {
    return new Response("Missing or invalid ?url=", { status: 400 });
  }
  const projectId = params.get("project");
  const bpId = params.get("bp");

  if (target.startsWith("http://")) {
    try {
      const { port } = await ensureSiteProxy(target);
      const t = new URL(target);
      const dest = new URL(t.pathname + t.search, `http://${new URL(req.url).hostname}:${port}`);
      dest.searchParams.set("__ds_project", projectId ?? "");
      dest.searchParams.set("__ds_bp", bpId ?? "");
      return Response.redirect(dest.toString(), 302);
    } catch (e) {
      return html(errorPage(`Could not start the editor proxy: ${(e as Error).message}`), 502);
    }
  }

  let res: Response;
  try {
    res = await fetch(target, {
      headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 DesignSync" },
      redirect: "follow",
    });
  } catch (e) {
    return html(errorPage(`Could not reach ${target}: ${(e as Error).message}`), 502);
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) {
    return new Response(res.body, { status: res.status, headers: { "content-type": type } });
  }
  const finalUrl = res.url || target;
  let page = await res.text();
  const base = `<base href="${escapeAttr(finalUrl)}">`;
  page = /<head[^>]*>/i.test(page) ? page.replace(/<head[^>]*>/i, (m) => `${m}${base}`) : base + page;
  page = injectIntoHtml(page, await editorInjection(projectId, bpId));
  return new Response(page, {
    status: res.status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

const html = (body: string, status: number) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const errorPage = (msg: string) =>
  `<!doctype html><body style="font:14px system-ui;padding:40px;color:#334155"><h3>Preview unavailable</h3><p>${msg
    .replace(/</g, "&lt;")}</p></body>`;
