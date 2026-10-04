// Fixture proxy: sits between the app and its backend API and records /
// replays responses, so scans of data-driven pages (search results, checkout)
// see the same cars and prices every time.
//
//   npm run fixtures -- --target=http://localhost:3002 [--port=3102] [--set=hertz]
//                       [--mode=auto|replay|record|pass] [--ignore=requestId,ts]
//                       [--delay=/rental/cars=8000]
//
// Then start the app with its API URL pointed here, e.g. for Hertz:
//   SERVER_API_URL=http://localhost:3102 NEXT_PUBLIC_SERVER_API_URL=http://localhost:3102 yarn dev
//
// Modes: auto (default) replays what exists and records the rest; replay never
// calls the backend (a miss answers 504); record always refreshes; pass only forwards.
import http from "http";
import path from "path";
import { DATA_DIR } from "../src/lib/store";
import {
  delayFor, fixtureKey, parseDelays, readFixture, writeFixture, type Fixture, type FixtureMode,
} from "../src/lib/fixtures";

const arg = (name: string) => process.argv.slice(2).filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));
const target = arg("target")[0];
const port = Number(arg("port")[0] ?? 3102);
const set = arg("set")[0] ?? "default";
const mode = (arg("mode")[0] ?? "auto") as FixtureMode;
const ignore = arg("ignore").flatMap((s) => s.split(",")).filter(Boolean);
const delays = parseDelays(arg("delay"));
if (!target || !["auto", "replay", "record", "pass"].includes(mode)) {
  console.error("Usage: npm run fixtures -- --target=http://localhost:3002 [--port=3102] [--set=name] [--mode=auto|replay|record|pass]");
  process.exit(1);
}
const dir = path.join(DATA_DIR, "fixtures", set.replace(/[^\w-]/g, "_"));

const HOP = new Set(["host", "connection", "content-length", "accept-encoding", "transfer-encoding", "keep-alive"]);
const TEXT = /json|text|xml|javascript|html|csv/;

const readBody = (req: http.IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });

const send = (res: http.ServerResponse, f: Pick<Fixture, "status" | "contentType" | "body" | "binary">, tag: string) => {
  res.writeHead(f.status, { "content-type": f.contentType, "x-designsync-fixture": tag });
  res.end(f.binary ? Buffer.from(f.body, "base64") : f.body);
};

async function forward(req: http.IncomingMessage, body: Buffer): Promise<Fixture> {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !HOP.has(k)) headers[k] = String(v);
  const up = await fetch(new URL(req.url ?? "/", target), {
    method: req.method,
    headers,
    body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : new Uint8Array(body),
    redirect: "manual",
  });
  const contentType = up.headers.get("content-type") ?? "application/octet-stream";
  const buf = Buffer.from(await up.arrayBuffer());
  const binary = !TEXT.test(contentType);
  return {
    request: { method: req.method ?? "GET", url: req.url ?? "/", body: body.length ? body.toString("utf8") : undefined },
    status: up.status,
    contentType,
    body: binary ? buf.toString("base64") : buf.toString("utf8"),
    binary: binary || undefined,
    recordedAt: new Date().toISOString(),
  };
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  try {
    const body = await readBody(req);
    const { key, file } = fixtureKey(req.method ?? "GET", req.url ?? "/", body.length ? body.toString("utf8") : undefined, ignore);
    const wait = delayFor(new URL(req.url ?? "/", "http://x").pathname, delays);
    if (wait) await new Promise((r) => setTimeout(r, wait));

    let tag: string;
    let fixture = mode === "auto" || mode === "replay" ? await readFixture(dir, file) : null;
    if (fixture) tag = "replay";
    else if (mode === "replay") {
      tag = "miss";
      fixture = { request: { method: req.method ?? "GET", url: req.url ?? "/" }, status: 504, contentType: "application/json",
        body: JSON.stringify({ error: "No recorded fixture for this request", key }), recordedAt: "" };
    } else {
      fixture = await forward(req, body);
      tag = mode === "pass" ? "pass" : "record";
      // Only successful responses are worth replaying.
      if (mode !== "pass" && fixture.status < 400) await writeFixture(dir, file, fixture);
      else if (mode !== "pass") tag = `pass (${fixture.status}, not recorded)`;
    }
    send(res, fixture, tag);
    console.log(`${tag.padEnd(7)} ${String(fixture.status).padEnd(4)} ${req.method} ${req.url} ${Date.now() - started}ms`);
  } catch (e) {
    console.error(`error   ${req.method} ${req.url}: ${(e as Error).message}`);
    res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: (e as Error).message }));
  }
});

server.listen(port, () => {
  console.log(`DesignSync fixture proxy on http://localhost:${port} → ${target}`);
  console.log(`mode: ${mode} · fixtures: ${dir}${delays.length ? ` · delays: ${delays.map((d) => `${d.prefix}=${d.ms}ms`).join(", ")}` : ""}`);
});
