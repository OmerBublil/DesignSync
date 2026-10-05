// Record/replay of backend API responses, so pages whose content comes from a
// live API (prices, car inventory, availability) render the same data every
// scan. The app under test is pointed at the fixture proxy instead of its API
// (e.g. SERVER_API_URL=http://localhost:3102); the proxy records real
// responses once and replays them afterwards — also server-side fetches,
// which in-browser request mocking can't reach.
import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";

export type FixtureMode = "auto" | "replay" | "record" | "pass";

export interface Fixture {
  request: { method: string; url: string; body?: string };
  status: number;
  contentType: string;
  /** Response body: UTF-8 text, or base64 when `binary`. */
  body: string;
  binary?: boolean;
  recordedAt: string;
}

/** Stable JSON: sorted keys, so the same payload always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Identifies a request: method + path + sorted query + body. Params listed in
 * `ignore` (query keys or top-level JSON body keys — e.g. a request id or a
 * timestamp) are left out so they don't break replay.
 */
export function fixtureKey(method: string, rawUrl: string, body?: string, ignore: string[] = []): { key: string; file: string } {
  const u = new URL(rawUrl, "http://fixture.local");
  const query = [...u.searchParams.entries()]
    .filter(([k]) => !ignore.includes(k))
    .sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  let bodyPart = "";
  if (body) {
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) for (const k of ignore) delete parsed[k];
      bodyPart = canonicalJson(parsed);
    } catch {
      bodyPart = body;
    }
  }
  const key = `${method.toUpperCase()} ${u.pathname}${query ? `?${query}` : ""}${bodyPart ? ` ${bodyPart}` : ""}`;
  const hash = createHash("sha1").update(key).digest("hex").slice(0, 12);
  const slug = `${method.toLowerCase()}${u.pathname.replace(/[^\w]+/g, "-")}`.replace(/-+$/, "").slice(0, 80);
  return { key, file: `${slug}-${hash}.json` };
}

export async function readFixture(dir: string, file: string): Promise<Fixture | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, file), "utf8")) as Fixture;
  } catch {
    return null;
  }
}

export async function writeFixture(dir: string, file: string, fixture: Fixture) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, file), JSON.stringify(fixture, null, 2));
}

/** Delay rules ("/rental/cars=8000"): hold matching responses to capture loading states. */
export function parseDelays(specs: string[]): { prefix: string; ms: number }[] {
  return specs.map((s) => {
    const i = s.lastIndexOf("=");
    const ms = Number(s.slice(i + 1));
    if (i <= 0 || !Number.isFinite(ms)) throw new Error(`Bad --delay "${s}" (expected /path=ms)`);
    return { prefix: s.slice(0, i), ms };
  });
}

export const delayFor = (pathname: string, rules: { prefix: string; ms: number }[]) =>
  rules.find((r) => pathname.startsWith(r.prefix))?.ms ?? 0;
