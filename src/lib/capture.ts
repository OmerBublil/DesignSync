// Renders the live website with a headless browser and extracts a
// structured snapshot: every visible element with its computed styles,
// geometry and a stable CSS selector, plus a full-page screenshot.
import { chromium, type Browser } from "playwright";
import { config } from "./config";
import { EXTRACT_FN } from "./inpage";
import { clipToViewport, runStepsInPage } from "./steps";
import type { CaptureArea, CaptureStep, DomNode } from "./types";

let browserPromise: Promise<Browser> | null = null;

export async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({ executablePath: config.chromiumPath() }).catch((e) => {
      browserPromise = null;
      throw new Error(
        `Could not start Chromium (${e.message}). Run "npx playwright install chromium" or set CHROMIUM_EXECUTABLE_PATH.`
      );
    });
  }
  return browserPromise;
}

export interface CaptureResult {
  screenshot: Buffer;
  nodes: DomNode[];
  width: number;
  height: number;
  title: string;
}

export interface CaptureOptions {
  url: string;
  viewport: { width: number; height: number };
  /** Extra CSS (e.g. the current change set) injected before capture. */
  overrideCss?: string;
  /** Interactions that bring the page into the designed state (popup open, etc.). */
  steps?: CaptureStep[];
  /** "viewport" captures one screen (popups); "page" the full scrolling page. */
  area?: CaptureArea;
  /** Project capture CSS (see Project.captureCss), applied before anything else is measured. */
  captureCss?: string;
}

const FREEZE_CSS = `*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}`;

export async function captureSite({ url, viewport, overrideCss, steps = [], area = "page", captureCss }: CaptureOptions): Promise<CaptureResult> {
  const browser = await getBrowser();
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  try {
    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
    } catch {
      // Some sites never reach network idle (analytics, websockets) — fall back.
      await page.goto(url, { waitUntil: "load", timeout: 30000 });
    }
    // Capture CSS first, so the change set (overrideCss) still wins where both apply.
    await page.addStyleTag({ content: FREEZE_CSS + (captureCss ?? "") + (overrideCss ?? "") });
    // Scroll through the page to trigger lazy-loaded content, then return to top.
    await page.evaluate(async () => {
      const step = window.innerHeight;
      for (let y = 0; y < document.documentElement.scrollHeight && y < 20000; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 60));
      }
      window.scrollTo(0, 0);
    });
    await page.evaluate(() => document.fonts?.ready);
    await page.waitForTimeout(300);
    // Interactions run after the lazy-load scroll: scrolling can close popups.
    await runStepsInPage(page, steps);

    const data = (await page.evaluate(EXTRACT_FN)) as { nodes: DomNode[]; width: number; height: number };
    if (area === "viewport") {
      const scrollY = await page.evaluate(() => window.scrollY);
      const screenshot = await page.screenshot({ fullPage: false, type: "png" });
      const nodes = clipToViewport(data.nodes, viewport, scrollY);
      return { screenshot, nodes, width: data.width, height: viewport.height, title: await page.title() };
    }
    const screenshot = await page.screenshot({ fullPage: true, type: "png" });
    return { screenshot, nodes: data.nodes, width: data.width, height: data.height, title: await page.title() };
  } finally {
    await context.close();
  }
}
