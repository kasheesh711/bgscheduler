import { describe, expect, it } from "vitest";
import { FIXTURE_NOW as now, staffFixture } from "@/components/hiring/__tests__/staff-fixture";
import { instant } from "../../model";
import { staffFreeTimes } from "../slots";
import { count, followUps, interviews, problems, results, roleFunnel, stageCounts } from "../tracking";

const roles = staffFixture().roles.filter((r) => r.active);
const role = (title: string) => roles.filter((r) => r.title.startsWith(title));

describe("staff tracking", () => {
  it("counts everyone who reached each step of a role's funnel", () => {
    expect(roleFunnel(role("Strategy")[0].candidates, now)).toEqual({
      people: 12, toInvite: 2, invited: 10, booked: 5, interviewed: 2, passed: 1, notBooked: 5, late: 3, resultNeeded: 0,
    });
    // A cancelled booking still counts as booked; a no-show is not interviewed.
    expect(roleFunnel(role("Talent")[0].candidates, now)).toMatchObject({ invited: 10, booked: 6, interviewed: 1, passed: 1, resultNeeded: 1 });
  });
  it("lists invited people with no booking, the longest wait first, with late and link flags", () => {
    const rows = followUps(roles, now);
    expect(rows).toHaveLength(16);
    expect(rows[0]).toMatchObject({ person: { name: "Jane Fixturak" }, days: 15, late: true, ended: true, soon: false });
    expect(rows.filter((r) => r.late)).toHaveLength(9);
    expect(rows.filter((r) => r.soon).map((r) => r.person.name)).toEqual(["Zen Fixtureth", "Fah Placeholder"]);
    // Exactly three days is late; one minute less is not.
    expect(followUps(roles, new Date(now.getTime() - 31 * 60_000)).filter((r) => r.late)).toHaveLength(3);
  });
  it("groups coming interviews by Bangkok day in time order and finds the ones that need a result", () => {
    const { days, resultNeeded } = interviews(roles, now);
    expect(days.map((d) => [d.date, d.items.length])).toEqual([["2026-12-03", 3], ["2026-12-04", 5], ["2026-12-07", 1], ["2026-12-08", 1]]);
    expect(days[1].items.map((r) => r.person.name)).toEqual(["Dew Trialwong", "Non Trialee", "Pim Placewan", "Ploy Specimchai", "Hana Trialsuk"]);
    expect(resultNeeded.map((r) => r.person.name)).toEqual(["May Exemplwan"]);
  });
  it("writes a number with the right singular or plural noun", () => {
    expect([count(0, "free time"), count(1, "free time"), count(2, "free time")]).toEqual(["0 free times", "1 free time", "2 free times"]);
    expect([count(1, "person", "people"), count(12, "person", "people")]).toEqual(["1 person", "12 people"]);
  });
  it("counts the people of a role by stage, in pipeline order, without the empty stages", () => {
    const people = role("Strategy")[0].candidates;
    const stages = stageCounts(people);
    expect(stages.reduce((n, s) => n + s.n, 0)).toBe(12);
    expect(stages.slice(0, 2)).toEqual([{ stage: "new", n: 2 }, { stage: "invited", n: 5 }]);
    expect(stages.every((s) => s.n > 0)).toBe(true);
    expect(stageCounts([])).toEqual([]);
  });
  it("lists results and problems", () => {
    expect(results(roles).map((r) => r.person.stage).sort()).toEqual(["no_show", "not_selected", "not_selected", "passed", "passed", "passed", "passed", "passed"]);
    expect(problems(roles).map((r) => [r.person.name, r.list[0]])).toEqual([
      ["Kai Testporn", "invite email failed"],
      ["Oat Demosiri", "Calendar: The calendar event could not be made."],
      ["Bank Placedee", "invite email not confirmed (check admin@'s Sent folder)"],
    ]);
  });
});

describe("staffFreeTimes", () => {
  const settings = { minutes: 30, dayStartMinute: 600, dayEndMinute: 1020, calendars: ["a@example.com"] };
  const dates = ["2026-12-04", "2026-12-07"];
  const cal = (busy: { start: Date; end: Date }[] = [], readable = true) => [{ email: "a@example.com", readable, busy }];
  it("counts each open start once across roles, less busy and held times", () => {
    const busy = [{ start: instant("2026-12-04", 600), end: instant("2026-12-04", 720) }];
    const held = [{ start: instant("2026-12-07", 780), end: instant("2026-12-07", 810) }];
    expect(staffFreeTimes([settings, settings], cal(busy), held, dates, now)).toEqual({
      until: "2026-12-07", total: 19, days: [{ date: "2026-12-04", count: 8 }, { date: "2026-12-07", count: 11 }],
    });
  });
  it("gives no number when a calendar cannot be read or no role is active", () => {
    expect(staffFreeTimes([settings], cal([], false), [], dates, now)).toBeNull();
    expect(staffFreeTimes([{ ...settings, calendars: ["other@example.com"] }], cal(), [], dates, now)).toBeNull();
    expect(staffFreeTimes([], cal(), [], dates, now)).toBeNull();
  });
});
