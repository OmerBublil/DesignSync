import { describe, expect, it } from "vitest";
import { CaptureStepsSchema, clipToViewport, resolveArea, resolveSteps, stepsReplayScript } from "@/lib/steps";

describe("capture steps", () => {
  it("accepts the supported step kinds and rejects unknown ones", () => {
    const steps = [
      { click: "[data-testid=coupon]" }, { hover: ".tip", nth: 1 }, { fill: "input[name=q]", value: "תל אביב" },
      { press: "Enter", on: "input[name=q]" }, { waitFor: "[role=dialog]", timeout: 5000 }, { wait: 200 }, { scrollTo: "#faq" },
    ];
    expect(CaptureStepsSchema.parse(steps)).toEqual(steps);
    expect(() => CaptureStepsSchema.parse([{ tap: "#x" }])).toThrow();
    expect(() => CaptureStepsSchema.parse([{ click: "#x", value: "y" }])).toThrow();
    expect(() => CaptureStepsSchema.parse([{ wait: -1 }])).toThrow();
  });

  it("prefers breakpoint steps over project steps", () => {
    const project = { steps: [{ click: "#a" }], captureArea: undefined };
    expect(resolveSteps(project, { steps: [{ click: "#m" }] })).toEqual([{ click: "#m" }]);
    expect(resolveSteps(project, {})).toEqual([{ click: "#a" }]);
    expect(resolveSteps({}, undefined)).toEqual([]);
    expect(resolveArea(project)).toBe("page");
  });

  it("builds a replay script that parses and escapes </script>", () => {
    const js = stepsReplayScript([{ fill: "input", value: "</script><b>" }, { click: "button" }]);
    expect(js).not.toContain("</script>");
    expect(() => new Function(js)).not.toThrow();
  });
});

describe("clipToViewport", () => {
  const n = (y: number, h: number) => ({ box: { x: 0, y, width: 10, height: h } });
  it("keeps what is on screen, relative to the scroll position", () => {
    const out = clipToViewport([n(0, 10), n(800, 30), n(900, 10), n(-50, 20), n(5, 0)], { width: 375, height: 812 });
    expect(out.map((o) => o.box.y)).toEqual([0, 800]);
    const scrolled = clipToViewport([n(1000, 10), n(100, 10)], { width: 375, height: 812 }, 500);
    expect(scrolled.map((o) => o.box.y)).toEqual([500]);
  });
});
