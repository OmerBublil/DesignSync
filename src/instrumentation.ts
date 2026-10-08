// Runs once when the server starts (see node_modules/next/dist/docs/01-app/02-guides/instrumentation.md).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.DESIGNSYNC_AUTOPILOT === "off") return;
  const { startAutopilotPoller } = await import("./lib/autopilot-poller");
  startAutopilotPoller();
}
