import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardStatus } from "../onboarding-workspace";

const html = (card: Parameters<typeof CardStatus>[0]["card"]) => renderToStaticMarkup(<CardStatus card={card} />);
const row = (status: "pending" | "running" | "made" | "failed", extra = {}) => ({ status, canvaEditUrl: null, error: null, ...extra });

describe("CardStatus", () => {
  it("shows nothing without a card row", () => expect(html(null)).toBe(""));
  it.each(["pending", "running"] as const)("%s shows waiting", (status) => expect(html(row(status))).toContain("Profile card: waiting"));
  it("made shows a Canva link that opens in a new tab", () => {
    const out = html(row("made", { canvaEditUrl: "https://www.canva.com/design/DTEST/edit" }));
    expect(out).toContain("Profile card: made");
    expect(out).toContain('href="https://www.canva.com/design/DTEST/edit"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noreferrer"');
    expect(out).toContain("Open in Canva");
  });
  it("made hides a link that is not on canva.com", () => {
    for (const url of ["https://evil.example/canva.com", "https://notcanva.com/x", "javascript:alert(1)", "nonsense"]) {
      expect(html(row("made", { canvaEditUrl: url }))).not.toContain("<a ");
    }
  });
  it("failed shows the error", () => expect(html(row("failed", { error: "No passed paper on record" }))).toContain("Profile card: failed — No passed paper on record"));
});
