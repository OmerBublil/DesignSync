// Where a gap lives on the design and on the live page.
import type { Box, Gap, Scan } from "./types";

export function gapBoxes(scan: Scan, g: Gap): { design?: Box; live?: Box } {
  const dn = g.designNodeId ? scan.designNodes.find((n) => n.id === g.designNodeId) : undefined;
  let d = g.domNodeId ? scan.domNodes.find((n) => n.id === g.domNodeId) : undefined;
  if (!d && g.selector) d = scan.domNodes.find((n) => n.selector === g.selector);
  return { design: dn?.box, live: d ? (dn?.type === "TEXT" ? d.textBox ?? d.box : d.box) : undefined };
}
