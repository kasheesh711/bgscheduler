import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StaffHiring } from "../staff-hiring";
import { CallBooking } from "../booking";
import { staffFixture } from "./staff-fixture";
import type { StaffDashboard } from "@/lib/hiring/staff/service";

const role = (title: string, seekJobId: string): StaffDashboard["roles"][number] => ({
  id: `00000000-0000-4000-8000-${seekJobId.padStart(12, "0")}`, seekJobId, title, active: true, mode: "meet", minutes: 30,
  dayStartMinute: 600, dayEndMinute: 1020, calendars: ["kem@example.com", "kem.personal@example.com"], guests: ["kem@example.com"],
  createdAt: new Date(0), updatedAt: new Date(0), candidates: [],
});
const data: StaffDashboard = {
  now: "2026-12-01T03:00:00.000Z",
  organizer: "admin@example.com",
  writes: true,
  calendars: [{ email: "kem@example.com", readable: true, reason: null }, { email: "kem.personal@example.com", readable: false, reason: "notFound" }],
  free: null,
  roles: [role("People Development Specialist", "95977289"), role("Talent Acquisition Executive", "96088431")],
};
data.roles[0].candidates.push({
  id: "11111111-1111-4111-8111-111111111111", name: "Ann Example", email: "ann@example.com", phone: null, seekApplicationId: "a1", alsoInvited: null,
  stage: "new", invitedAt: null, linkExpiresAt: null, interviewStart: null, meetUrl: null, attendanceConfirmed: false, moved: false, calendarError: null, resultNote: null, actions: ["invite", "cancel"], messages: [], retry: false,
});

describe("StaffHiring", () => {
  it("shows each role, the unreadable calendar warning, and Send for a new person", () => {
    const html = renderToStaticMarkup(<StaffHiring initial={data} />);
    expect(html).toContain("People Development Specialist");
    expect(html).toContain("Talent Acquisition Executive");
    expect(html).toContain("kem.personal@example.com is not shared");
    expect(html).toContain("No times are offered until every calendar is readable");
    expect(html).toContain("Send invite to all 1");
    expect(html).toContain("Tutor hiring");
  });
});

describe("StaffHiring screening criteria", () => {
  const html = renderToStaticMarkup(<StaffHiring initial={staffFixture()} />);
  it("shows a closed, read-only part for each of the four known roles and none for another job id", () => {
    expect(html.split("Screening criteria").length - 1).toBe(4);
    expect(html).not.toMatch(/<details[^>]*open[^>]*><summary[^>]*>Screening criteria/);
    expect(html).toContain("Agrees with Kem&#x27;s prescreen: 37 of 37 passes right, 37 of 40 found (87 applicants).");
    expect(html).toContain("Agrees with Kem&#x27;s prescreen: 27 of 32 passes right, 27 of 30 found (70 applicants).");
    expect(html).toContain("Draft: 2 applicants in the record. Too few to measure.");
    expect(html.split(">Draft</span>").length - 1).toBe(2);
  });
});

describe("StaffHiring tracking (made-up people, the clock at Thu 3 Dec 2026 09:30 Bangkok)", () => {
  const render = () => renderToStaticMarkup(<StaffHiring initial={staffFixture()} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  it("shows the funnel of each role and the free times against people still to book", () => {
    const text = render();
    expect(text).toMatch(/Strategy &amp; Operations Excellence Executive · 12 people Invited 10 Booked 5 Interviewed 2 Passed 1/);
    expect(text).toMatch(/58 free times to Thu 17 Dec · 16 still to book · 6 to invite/);
  });
  it("lists tomorrow's interviews in time order and the interview with no result", () => {
    const text = render();
    expect(text).toMatch(/Tomorrow · Fri 4 Dec · 5 10:00 Dew Trialwong .* 10:30 Non Trialee .* 13:00 Pim Placewan .* 14:00 Ploy Specimchai .* 15:00 Hana Trialsuk/);
    expect(text).toMatch(/Result needed May Exemplwan/);
  });
  it("keeps the paused test role out of the counts", () => {
    const text = render();
    expect(text).toContain("Paused roles (1)");
    expect(text).toContain("Not counted (paused): Test role, SEEK 99999999");
    expect(text).toMatch(/All roles · 42 people/);
    expect(text).toMatch(/3 to fix/);
  });
  it("says each figure once, names the day tiles, and uses the right singular", () => {
    const text = render();
    expect(text.match(/16 still to book/g)).toHaveLength(1);
    expect(text).not.toMatch(/not booked|need a result|Not booked/);
    expect(text).toContain("3 late to book");
    expect(text).toContain("Free times by day");
    expect(text).toContain("10 to come");
    expect(text).toContain("Show all 16");
    expect(text).toContain("Show 1 person");
    expect(text).not.toMatch(/\b1 people|all 0\b/);
  });
});

describe("CallBooking for a staff interview", () => {
  it("asks for no phone number and names the role", () => {
    const view = { kind: "staff" as const, role: "People Development Specialist", mode: "meet" as const, location: null, minutes: 30, enabled: true,
      slots: [{ date: "2026-12-02", start: "2026-12-02T03:00:00.000Z", end: "2026-12-02T03:30:00.000Z" }], call: null, canMove: false, notice: null };
    const html = renderToStaticMarkup(<CallBooking token="t" view={view} reload={async () => {}} />);
    expect(html).toContain("People Development Specialist interview");
    expect(html).not.toContain("Your phone number");
    expect(html).toContain("Confirm interview");
  });
});
