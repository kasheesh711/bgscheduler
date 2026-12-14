import type { StaffDashboard } from "@/lib/hiring/staff/service";

type Role = StaffDashboard["roles"][number];
type Person = Role["candidates"][number];
type Message = Person["messages"][number];

/** The clock of the made-up data: Thursday 3 December 2026, 09:30 in Bangkok. Every name is made up. */
export const FIXTURE_NOW = new Date("2026-12-03T02:30:00Z");
const at = (day: string, time: string) => new Date(`2026-${day}T${time}:00+07:00`).toISOString();
const DAY = 86400_000;

let seq = 0;
function person(name: string, stage: Person["stage"], invited: string | null, interview: string | null, extra: Partial<Person> = {}): Person {
  const n = String(++seq).padStart(12, "0");
  const booked = stage === "booked";
  const sent = (kind: Message["kind"]): Message => ({ kind, status: "sent", error: null, sentAt: invited });
  return {
    id: `11111111-1111-4111-8111-${n}`, name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`, phone: `08${n.slice(-8)}`,
    seekApplicationId: `app-${seq}`, alsoInvited: null, stage, invitedAt: invited,
    linkExpiresAt: invited ? new Date(Date.parse(invited) + 14 * DAY).toISOString() : null,
    interviewStart: interview, meetUrl: booked ? "https://meet.google.com/abc-defg-hij" : null, attendanceConfirmed: false, moved: false, calendarError: null, resultNote: null,
    actions: stage === "new" ? ["invite", "cancel"] : stage === "invited" ? ["newLink", "cancel"]
      : booked ? (interview && Date.parse(interview) <= FIXTURE_NOW.getTime() ? ["rebook", "cancel", "result"] : ["rebook", "cancel"])
      : stage === "cancelled" || stage === "no_show" ? ["newLink"] : [],
    messages: invited ? [sent("invite"), ...(interview ? [sent("confirmed")] : [])] : [],
    retry: false,
    ...extra,
  };
}
const role = (title: string, seekJobId: string, candidates: Person[], active = true): Role => ({
  id: `00000000-0000-4000-8000-${seekJobId.padStart(12, "0")}`, seekJobId, title, active, mode: "meet", minutes: 30,
  dayStartMinute: 600, dayEndMinute: 1020, calendars: ["interviewer@example.com"], guests: ["interviewer@example.com"],
  createdAt: new Date(0), updatedAt: new Date(0), candidates,
});

const D3 = at("11-30", "09:00"), D2 = at("11-30", "22:00"), D1 = at("12-01", "23:00");
const bad = (status: Message["status"]): Message[] => [{ kind: "invite", status, error: "Delivery needs review.", sentAt: null }];

/** Four office roles with people in every stage, and one paused test role. */
export function staffFixture(): StaffDashboard {
  seq = 0;
  return {
    now: FIXTURE_NOW.toISOString(),
    organizer: "admin@example.com",
    writes: true,
    calendars: [{ email: "interviewer@example.com", readable: true, reason: null }],
    // 10 working days from Fri 4 Dec; 58 free times.
    free: { until: "2026-12-17", total: 58, days: [
      ["2026-12-04", 5], ["2026-12-07", 9], ["2026-12-08", 8], ["2026-12-09", 6], ["2026-12-10", 0],
      ["2026-12-11", 4], ["2026-12-14", 7], ["2026-12-15", 7], ["2026-12-16", 6], ["2026-12-17", 6],
    ].map(([date, count]) => ({ date: date as string, count: count as number })) },
    roles: [
      role("Marketing Operation & Campaign Executive", "95580121", [
        person("Arun Testwong", "new", null, null), person("Bella Samplesri", "new", null, null), person("Chai Mockdee", "new", null, null),
        person("Dara Fixturat", "invited", D3, null), person("Ekk Demochai", "invited", D3, null),
        person("Fah Placeholder", "invited", at("11-21", "09:00"), null), person("Gun Exemplar", "invited", D1, null),
        person("Hana Trialsuk", "booked", D2, at("12-04", "15:00")), person("Ink Specimen", "booked", D2, at("12-07", "10:00")),
        person("Jom Dummyrat", "passed", D2, at("12-02", "13:00"), { resultNote: "Strong campaign examples" }),
      ]),
      role("People Development Specialist", "95977289", [
        person("Kai Testporn", "invited", D3, null, { messages: bad("failed"), retry: true }),
        person("Lada Samplekul", "invited", D2, null), person("Mew Mockthong", "invited", D2, null),
        person("Nam Fixturee", "booked", D2, at("12-03", "10:00")),
        person("Oat Demosiri", "booked", D2, at("12-03", "16:00"), { calendarError: "The calendar event could not be made.", retry: true, meetUrl: null }),
        person("Pim Placewan", "booked", D2, at("12-04", "13:00"), { moved: true }),
        person("Rin Exemplee", "not_selected", D2, at("12-02", "14:00"), { resultNote: "No training experience" }),
        person("Sun Trialchai", "passed", D2, at("12-02", "10:30")), person("Tan Specimek", "passed", D2, at("12-02", "16:00")),
      ]),
      role("Strategy & Operations Excellence Executive", "95977323", [
        person("Una Dummysak", "new", null, null), person("Vee Testnaka", "new", null, null),
        person("Win Samplepat", "invited", D3, null), person("Yok Mocksiri", "invited", D3, null),
        person("Zen Fixtureth", "invited", at("11-20", "10:00"), null), person("Aom Demowit", "invited", D1, null),
        person("Bank Placedee", "invited", D2, null, { messages: bad("uncertain") }),
        person("Cake Exemplar", "booked", D2, at("12-03", "14:00")), person("Dew Trialwong", "booked", D2, at("12-04", "10:00")),
        person("Earn Specimsri", "booked", D2, at("12-08", "15:30")),
        person("Film Dummykul", "passed", D2, at("12-02", "10:00"), { resultNote: "Clear thinker" }),
        person("Gift Testrat", "not_selected", D2, at("12-02", "11:00")),
      ]),
      role("Talent Acquisition Executive", "96088431", [
        person("Hong Samplee", "new", null, null),
        person("Ice Mockchai", "invited", D3, null), person("Jane Fixturak", "invited", at("11-18", "09:00"), null),
        person("Kong Demothong", "invited", D2, null), person("Lin Placesuk", "invited", D2, null),
        person("May Exemplwan", "booked", D2, at("12-02", "15:00")),
        person("Non Trialee", "booked", D2, at("12-04", "10:30")), person("Ploy Specimchai", "booked", D2, at("12-04", "14:00")),
        person("Q Dummysiri", "passed", D2, at("12-02", "11:30")),
        person("Rose Testwit", "no_show", D2, at("12-02", "13:30")),
        person("Sky Sampledee", "cancelled", D2, at("12-07", "11:00")),
      ]),
      role("Test role", "99999999", [person("Tee Mocktest", "cancelled", null, null, { actions: ["newLink"] })], false),
    ],
  };
}
