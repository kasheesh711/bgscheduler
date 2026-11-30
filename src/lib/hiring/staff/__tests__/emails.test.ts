import { describe, expect, it } from "vitest";
import { staffCancelledEmail, staffConfirmedEmail, staffInviteEmail } from "../emails";

const start = new Date("2026-12-02T07:00:00Z"), end = new Date("2026-12-02T07:30:00Z");

describe("staff emails", () => {
  it("use the Careers line and never the tutor process", () => {
    for (const email of [
      staffInviteEmail({ name: "Ann Example", role: "People Development Specialist", mode: "meet", minutes: 30, link: "https://x.test/hiring/book/abc", closes: end }),
      staffConfirmedEmail({ name: "Ann Example", role: "People Development Specialist", start, end, mode: "meet", meetUrl: "https://meet.google.com/abc-defg-hij", location: "Office", moveLink: null }),
      staffCancelledEmail({ name: "Ann Example", role: "People Development Specialist", start }),
    ]) {
      expect(email.html).toContain("Careers");
      expect(email.html).not.toContain("Tutor hiring");
      expect(email.text).not.toContain("How our process works");
      expect(email.text).toContain("The BeGifted team");
    }
  });
  it("the invite holds the link and the close date; the confirmation holds the time and the Meet link", () => {
    const invite = staffInviteEmail({ name: "Ann", role: "Role", mode: "meet", minutes: 30, link: "https://x.test/hiring/book/abc", closes: end });
    expect(invite.text).toContain("https://x.test/hiring/book/abc");
    expect(invite.text).toContain("Wednesday 2 December");
    const confirmed = staffConfirmedEmail({ name: "Ann", role: "Role", start, end, mode: "meet", meetUrl: "https://meet.google.com/abc-defg-hij", location: "Office", moveLink: "https://x.test/m" });
    expect(confirmed.text).toContain("14:00–14:30 (Bangkok)");
    expect(confirmed.text).toContain("https://meet.google.com/abc-defg-hij");
    expect(confirmed.text).toContain("https://x.test/m");
  });
});
