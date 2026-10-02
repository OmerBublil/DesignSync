// Quick engine check: runs the full matching/diff pipeline on the demo pages.
//   npx tsx scripts/engine-check.ts [desktop|tablet|mobile]
import { readFileSync } from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { captureSite } from "../src/lib/capture";
import { computeGaps } from "../src/lib/diff";
import { extractRootFromJson, figmaToDesignNodes } from "../src/lib/figma";
import { matchNodes } from "../src/lib/match";
import { pixelDiff } from "../src/lib/pixel";

async function main() {
const root = process.cwd();
const bp = process.argv[2] ?? "desktop";
const json = JSON.parse(readFileSync(path.join(root, `public/demo/design/lumen-${bp}.figma.json`), "utf8"));
const design = figmaToDesignNodes(extractRootFromJson(json));
const cap = await captureSite({
  url: pathToFileURL(path.join(root, "public/demo/index.html")).href,
  viewport: { width: design.width, height: 900 },
});
const matches = matchNodes(design.nodes, cap.nodes);
const gaps = computeGaps(design.nodes, cap.nodes, matches);
const pix = pixelDiff(readFileSync(path.join(root, `public/demo/design/lumen-${bp}.png`)), cap.screenshot);
console.log(`design nodes: ${design.nodes.filter((n) => n.meaningful).length} meaningful / ${design.nodes.length}`);
console.log(`dom nodes: ${cap.nodes.length}, matches: ${matches.length}, gaps: ${gaps.length}, pixel mismatch ${pix.percent}%`);
for (const g of gaps) console.log(`[${g.severity}] ${g.category} ${g.property} "${g.label}" ${g.selector ?? ""}  expected=${g.expected} actual=${g.actual}`);
process.exit(0);
}
main();
