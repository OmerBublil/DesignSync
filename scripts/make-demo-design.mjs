// Generates the offline demo "Figma" design from public/demo/target.html.
// Output mimics the Figma REST API response of GET /v1/files/:key/nodes so
// the demo exercises exactly the same parser as a real Figma file.
//
//   node scripts/make-demo-design.mjs
import { chromium } from "playwright";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { pathToFileURL } from "url";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const target = pathToFileURL(path.join(root, "public/demo/target.html")).href;
const outDir = path.join(root, "public/demo/design");
const BREAKPOINTS = [
  { id: "desktop", name: "Desktop", width: 1440 },
  { id: "tablet", name: "Tablet", width: 834 },
  { id: "mobile", name: "Mobile", width: 390 },
];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
await mkdir(outDir, { recursive: true });
for (const bp of BREAKPOINTS) {
  const page = await browser.newPage({ viewport: { width: bp.width, height: 900 } });
  await page.goto(target, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);

  const document = await page.evaluate((frameName) => {
    let nextId = 1;
    const id = () => `1:${nextId++}`;
    const px = (v) => parseFloat(v) || 0;
    const parseRgb = (s) => {
      const m = s.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return { r: r / 255, g: g / 255, b: b / 255, a };
    };
    const solid = (s) => {
      const c = parseRgb(s);
      return c && c.a > 0 ? [{ type: "SOLID", visible: true, color: c }] : [];
    };
    const rect = (r) => ({ x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height });

    function convert(el) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return null; // hidden at this breakpoint
      const r = el.getBoundingClientRect();
      const node = {
        id: id(),
        name: el.className ? `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}` : el.tagName.toLowerCase(),
        type: "FRAME",
        absoluteBoundingBox: rect(r),
        fills: solid(cs.backgroundColor),
        strokes: px(cs.borderTopWidth) > 0 ? solid(cs.borderTopColor) : [],
        strokeWeight: px(cs.borderTopWidth),
        cornerRadius: px(cs.borderTopLeftRadius),
        children: [],
      };
      if (["flex", "grid", "inline-flex"].includes(cs.display) || px(cs.paddingTop) || px(cs.paddingLeft)) {
        node.layoutMode = cs.flexDirection === "column" ? "VERTICAL" : "HORIZONTAL";
        node.paddingTop = px(cs.paddingTop);
        node.paddingRight = px(cs.paddingRight);
        node.paddingBottom = px(cs.paddingBottom);
        node.paddingLeft = px(cs.paddingLeft);
        node.itemSpacing = cs.rowGap === "normal" ? 0 : px(cs.rowGap);
      }
      // Text content becomes a TEXT layer (like a designer would draw it).
      const textNodes = [...el.childNodes].filter((c) => c.nodeType === 3 && c.textContent.trim());
      if (textNodes.length) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const tr = range.getBoundingClientRect();
        const fs = px(cs.fontSize);
        node.children.push({
          id: id(),
          name: el.textContent.trim().slice(0, 30),
          type: "TEXT",
          characters: el.textContent.trim().replace(/\s+/g, " "),
          absoluteBoundingBox: { x: tr.left + scrollX, y: tr.top + scrollY, width: tr.width, height: tr.height },
          absoluteRenderBounds: { x: tr.left + scrollX, y: tr.top + scrollY, width: tr.width, height: tr.height },
          fills: solid(cs.color),
          style: {
            fontFamily: cs.fontFamily.split(",")[0].replace(/["']/g, "").trim(),
            fontWeight: parseInt(cs.fontWeight, 10),
            fontSize: fs,
            lineHeightPx: cs.lineHeight === "normal" ? Math.round(fs * 1.2) : px(cs.lineHeight),
            letterSpacing: cs.letterSpacing === "normal" ? 0 : px(cs.letterSpacing),
            textAlignHorizontal: cs.textAlign === "center" ? "CENTER" : cs.textAlign === "right" ? "RIGHT" : "LEFT",
          },
        });
      }
      for (const c of el.children) { const k = convert(c); if (k) node.children.push(k); }
      if (!node.children.length && node.fills.length) node.type = "RECTANGLE";
      return node;
    }

    const body = document.body;
    const frame = convert(body);
    frame.name = frameName;
    frame.absoluteBoundingBox = { x: 0, y: 0, width: innerWidth, height: document.documentElement.scrollHeight };
    frame.fills = [{ type: "SOLID", visible: true, color: { r: 1, g: 1, b: 1, a: 1 } }];
    return frame;
  }, `${bp.name} — Lumen landing`);

  const response = { name: "Lumen — Marketing site", nodes: { [document.id]: { document } } };
  await writeFile(path.join(outDir, `lumen-${bp.id}.figma.json`), JSON.stringify(response, null, 1));
  await page.screenshot({ path: path.join(outDir, `lumen-${bp.id}.png`), fullPage: true });
  await page.close();
}
await browser.close();
console.log("Demo design written to public/demo/design/");
