import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FunnelChart, stageColors } from "../funnel-chart";
import { funnelSteps } from "@/lib/hiring/current-funnel";

describe("funnel chart", () => {
  it("has one palette colour per stage", () => {
    expect(stageColors).toHaveLength(funnelSteps.length);
  });
  it("labels each wide band with its share, count and stage name", () => {
    const stages = funnelSteps.map((stage, i) => ({ stage, count: i < 2 ? 50 : 0, dated: 0, completed: 0, current: null, history: null }));
    const html = renderToStaticMarkup(
      <FunnelChart stages={stages} highlight={null} onHighlight={() => {}} onSelect={() => {}} onDrop={() => {}} />,
    );
    expect(html).toContain("Application screening · 50 candidates · 50.0%");
    expect(html).toContain(">50%<");
    expect(html).toContain(">Screening<");
  });
});
