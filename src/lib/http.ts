// Helpers for API route handlers.
import { ConfigError } from "./config";

export function jsonError(e: unknown, status = 500) {
  const err = e as Error;
  const code = err instanceof ConfigError ? 412 : status;
  console.error("[api]", err);
  return Response.json({ error: err?.message ?? String(e) }, { status: code });
}

export function notFound(what = "Not found") {
  return Response.json({ error: what }, { status: 404 });
}
