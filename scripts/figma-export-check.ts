import { readFileSync } from "fs";
import { pathToFileURL } from "url";
import path from "path";
import { captureSite } from "../src/lib/capture";
import { computeGaps } from "../src/lib/diff";
import { extractRootFromJson, figmaToDesignNodes } from "../src/lib/figma";
import { matchNodes } from "../src/lib/match";
import { pixelDiff, pngSize } from "../src/lib/pixel";
async function main() {
  const [jsonPath, pngPath] = process.argv.slice(2);
  const r = figmaToDesignNodes(extractRootFromJson(JSON.parse(readFileSync(jsonPath, "utf8"))));
  console.log("frame", r.width, r.height, "png", pngSize(readFileSync(pngPath)));
  console.log("meaningful", r.nodes.filter((n) => n.meaningful).length, "of", r.nodes.length);
  const cap = await captureSite({ url: pathToFileURL(path.resolve("public/demo/index.html")).href, viewport: { width: r.width, height: 900 } });
  const m = matchNodes(r.nodes, cap.nodes);
  const gaps = computeGaps(r.nodes, cap.nodes, m);
  console.log("matches", m.length, "gaps", gaps.length, "px", pixelDiff(readFileSync(pngPath), cap.screenshot).percent);
  for (const g of gaps) console.log(`[${g.severity}] ${g.property} "${g.label}" ${g.expected} vs ${g.actual}`);
  process.exit(0);
}
main();
