import type { StaffDashboard } from "./service";

/** Read-only tracking for the Staff hiring tab: every figure comes from the dashboard rows, nothing is stored. */
type Role = StaffDashboard["roles"][number];
type Person = Role["candidates"][number];
export type Tracked = { person: Person; role: Role };

/** An invite with no booking after this many whole days is late. */
export const FOLLOW_UP_DAYS = 3;
/** A link that ends within this many days is "ending soon". */
export const LINK_SOON_DAYS = 2;
const DAY = 86400_000;
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
export const bangkokDay = (at: Date | string) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

/** One role's funnel. Each step counts everyone who reached it, so the numbers only go down. */
export function roleFunnel(people: Person[], now: Date) {
  const count = (test: (p: Person) => boolean) => people.filter(test).length;
  return {
    people: people.length,
    toInvite: count((p) => p.stage === "new"),
    invited: count((p) => !!p.invitedAt),
    // Cancel keeps the interview time for the record; a new link clears it.
    booked: count((p) => !!p.interviewStart),
    interviewed: count((p) => p.stage === "passed" || p.stage === "not_selected"),
    passed: count((p) => p.stage === "passed"),
    notBooked: count((p) => p.stage === "invited"),
    late: count((p) => p.stage === "invited" && now.getTime() - ms(p.invitedAt) >= FOLLOW_UP_DAYS * DAY),
    resultNeeded: count((p) => p.stage === "booked" && ms(p.interviewStart) <= now.getTime()),
  };
}

const each = (roles: Role[]) => roles.flatMap((role) => role.candidates.map((person) => ({ person, role })));

/** Invited people with no booking, the longest wait first. */
export function followUps(roles: Role[], now: Date) {
  return each(roles).filter(({ person }) => person.stage === "invited").map((row) => {
    const left = ms(row.person.linkExpiresAt) - now.getTime();
    const days = Math.max(0, Math.floor((now.getTime() - ms(row.person.invitedAt)) / DAY));
    return { ...row, days, late: days >= FOLLOW_UP_DAYS, ended: !(left > 0), soon: left > 0 && left <= LINK_SOON_DAYS * DAY };
  }).sort((a, b) => b.days - a.days || ms(a.person.linkExpiresAt) - ms(b.person.linkExpiresAt));
}

/** Booked interviews: the ones that started and wait for a result, then the coming ones by Bangkok day in time order. */
export function interviews(roles: Role[], now: Date) {
  const booked = each(roles).filter(({ person }) => person.stage === "booked" && person.interviewStart)
    .sort((a, b) => ms(a.person.interviewStart) - ms(b.person.interviewStart));
  const coming = booked.filter(({ person }) => ms(person.interviewStart) > now.getTime());
  const days = [...new Set(coming.map(({ person }) => bangkokDay(person.interviewStart!)))];
  return {
    resultNeeded: booked.filter(({ person }) => ms(person.interviewStart) <= now.getTime()),
    days: days.map((date) => ({ date, items: coming.filter(({ person }) => bangkokDay(person.interviewStart!) === date) })),
  };
}

/** People with a result, the latest interview first. */
export const results = (roles: Role[]) =>
  each(roles).filter(({ person }) => person.stage === "passed" || person.stage === "not_selected" || person.stage === "no_show")
    .sort((a, b) => ms(b.person.interviewStart) - ms(a.person.interviewStart));

/** What went wrong for one person: a calendar error, or an email that failed or that Gmail did not confirm. */
export const personProblems = (person: Person) => [
  ...(person.calendarError ? [`Calendar: ${person.calendarError}`] : []),
  ...person.messages.filter((m) => m.status === "failed" || m.status === "uncertain" || m.status === "sending")
    .map((m) => `${m.kind} email ${m.status === "failed" ? "failed" : "not confirmed (check admin@'s Sent folder)"}`),
];
export const problems = (roles: Role[]) =>
  each(roles).flatMap((row) => { const list = personProblems(row.person); return list.length ? [{ ...row, list }] : []; });

/** A number with its noun: "1 person", "2 people", "1 free time", "0 free times". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const STAGES = ["new", "invited", "booked", "passed", "not_selected", "no_show", "cancelled"] as const satisfies readonly Person["stage"][];
/** The stages that have people, in pipeline order, each with its count: the filter above a role's people table. */
export const stageCounts = (people: Person[]) =>
  STAGES.map((stage) => ({ stage, n: people.filter((p) => p.stage === stage).length })).filter((s) => s.n > 0);
