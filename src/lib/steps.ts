// "Steps before capture": a short script of interactions (click, type, wait…)
// that brings the page into an intermediate state — an open popup, a date
// picker, an active search, an error message — before it is scanned. The same
// steps run in Playwright for scans and inside the editor iframe, so the
// workbench shows the state being fixed.
//
// Selectors are plain CSS (they must work in both places); prefer
// [data-testid=…] or stable ids over generated class names.
import type { Page } from "playwright";
import { z } from "zod";
import type { Breakpoint, Box, CaptureArea, CaptureStep, Project } from "./types";

const selector = z.string().min(1).max(500);

export const CaptureStepSchema: z.ZodType<CaptureStep> = z.union([
  z.object({ click: selector, nth: z.number().int().min(0).optional() }).strict(),
  z.object({ hover: selector, nth: z.number().int().min(0).optional() }).strict(),
  z.object({ fill: selector, value: z.string().max(2000) }).strict(),
  z.object({ press: z.string().min(1).max(40), on: selector.optional() }).strict(),
  z.object({ waitFor: selector, timeout: z.number().int().min(0).max(60000).optional() }).strict(),
  z.object({ wait: z.number().int().min(0).max(30000) }).strict(),
  z.object({ scrollTo: selector }).strict(),
]);

export const CaptureStepsSchema = z.array(CaptureStepSchema).max(40);

/** Breakpoint steps override the project's (mobile and desktop UIs often differ). */
export function resolveSteps(project: Pick<Project, "steps">, bp?: Pick<Breakpoint, "steps">): CaptureStep[] {
  return bp?.steps ?? project.steps ?? [];
}

export function resolveArea(project: Pick<Project, "captureArea">): CaptureArea {
  return project.captureArea ?? "page";
}

const describe = (s: CaptureStep): string => JSON.stringify(s);

/** Runs steps in Playwright. Throws a readable error naming the failing step. */
export async function runStepsInPage(page: Page, steps: CaptureStep[]) {
  for (const [i, step] of steps.entries()) {
    try {
      if ("click" in step) await page.locator(step.click).nth(step.nth ?? 0).click({ timeout: 10000 });
      else if ("hover" in step) await page.locator(step.hover).nth(step.nth ?? 0).hover({ timeout: 10000 });
      else if ("fill" in step) await page.locator(step.fill).first().fill(step.value, { timeout: 10000 });
      else if ("press" in step) {
        if (step.on) await page.locator(step.on).first().press(step.press, { timeout: 10000 });
        else await page.keyboard.press(step.press);
      } else if ("waitFor" in step) {
        await page.locator(step.waitFor).first().waitFor({ state: "visible", timeout: step.timeout ?? 10000 });
      } else if ("wait" in step) await page.waitForTimeout(step.wait);
      else if ("scrollTo" in step) await page.locator(step.scrollTo).first().scrollIntoViewIfNeeded({ timeout: 10000 });
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0];
      throw new Error(`Step ${i + 1} ${describe(step)} failed: ${msg}`);
    }
  }
  // Let the UI settle after the last interaction (popups often animate in).
  if (steps.length) await page.waitForTimeout(400);
}

/**
 * Browser-side replay for the editor iframe. Returns a self-contained script.
 * Events are dispatched the way React listens for them (pointer + mouse, and
 * the native value setter + `input` event for fields).
 */
export function stepsReplayScript(steps: CaptureStep[]): string {
  return `(function () {
  var steps = ${JSON.stringify(steps).replace(/</g, "\\u003c")};
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var find = async function (sel, nth, timeout) {
    var end = Date.now() + (timeout || 10000);
    while (Date.now() < end) {
      var all = document.querySelectorAll(sel), el = all[nth || 0];
      if (el && el.getClientRects().length) return el;
      await sleep(100);
    }
    throw new Error('not found: ' + sel);
  };
  var fire = function (el, types) {
    types.forEach(function (t) {
      var Ctor = t.indexOf('pointer') === 0 && window.PointerEvent ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(t, { bubbles: true, cancelable: true, view: window }));
    });
  };
  var run = async function () {
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i];
      try {
        if (s.click) { var c = await find(s.click, s.nth); c.scrollIntoView({ block: 'center' }); fire(c, ['pointerdown', 'mousedown', 'pointerup', 'mouseup']); c.click(); }
        else if (s.hover) { var h = await find(s.hover, s.nth); fire(h, ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']); }
        else if (s.fill) {
          var f = await find(s.fill); f.focus();
          var proto = f.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
          setter.call(f, s.value);
          f.dispatchEvent(new Event('input', { bubbles: true }));
          f.dispatchEvent(new Event('change', { bubbles: true }));
        }
        else if (s.press) {
          var t = s.on ? await find(s.on) : (document.activeElement || document.body);
          ['keydown', 'keyup'].forEach(function (k) { t.dispatchEvent(new KeyboardEvent(k, { key: s.press, bubbles: true })); });
        }
        else if (s.waitFor) await find(s.waitFor, 0, s.timeout);
        else if (typeof s.wait === 'number') await sleep(s.wait);
        else if (s.scrollTo) (await find(s.scrollTo)).scrollIntoView({ block: 'start' });
      } catch (e) {
        console.warn('[DesignSync] step ' + (i + 1) + ' failed', s, e);
        window.parent.postMessage({ source: 'designsync', type: 'ds:steps', ok: false, step: i + 1, error: String(e && e.message || e) }, '*');
        return;
      }
    }
    await sleep(400);
    window.parent.postMessage({ source: 'designsync', type: 'ds:steps', ok: true, count: steps.length }, '*');
  };
  var start = function () { setTimeout(run, 300); };
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();`;
}

/**
 * Viewport-only states (popups, open menus): keep only what lies inside the
 * visible screen, with coordinates relative to the viewport.
 */
export function clipToViewport<T extends { box: Box; textBox?: Box }>(
  nodes: T[],
  viewport: { width: number; height: number },
  scrollY = 0
): T[] {
  const shift = (b: Box): Box => ({ ...b, y: b.y - scrollY });
  return nodes
    .map((n) => ({ ...n, box: shift(n.box), ...(n.textBox ? { textBox: shift(n.textBox) } : {}) }))
    .filter((n) => n.box.height > 0 && n.box.y < viewport.height && n.box.y + n.box.height > 0);
}
