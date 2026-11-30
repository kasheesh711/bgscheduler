# Staff Hiring (non-tutor roles) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A separate `/hiring/staff` tab where full-access admins invite the boss's SEEK Prescreen candidates for office roles to book a 30-minute interview with Kem at a time free on every calendar of the role.

**Architecture:** Three new tables (`hiring_staff_roles`, `hiring_staff_candidates`, `hiring_staff_messages`) and a new folder `src/lib/hiring/staff/`. Reused: booking tokens (new kind `staff-interview`), the public page `/hiring/book/[token]` (its `CallBooking` component), the Google OAuth calendar request, the BeGifted email shell, and the admin@ Gmail sender. Nothing in the tutor tables, outbox, stages or settings changes. The Mac worker gets one guarded Prescreen-only block.

**Tech Stack:** Next.js 16 App Router, TypeScript, Drizzle (neon-http + `withDatabaseTransaction` for locks), Zod, Vitest (unit + Testcontainers integration), Playwright (Mac worker only).

**Spec:** `docs/superpowers/specs/2026-11-30-staff-hiring-design.md` (approved by Kevin, 30 Nov 2026).

## Changes after approval

Kevin changed four points on 30 Nov 2026 at about 23:00 (design section "Changes after approval"). Built that way:
`guests` beside `calendars` (seed: calendars = kem.w@ only, guests = both addresses); Task 6 (Mac worker) is replaced by
`scripts/hiring-staff-import.ts` and `importStaffCandidates`; `in_prescreen` and "Add a role" are dropped; Send skips a
person already invited for another role. Code review also asked for a link generation (`invited_at`) in the event id and
the email keys, so a cancelled time booked again gets its own event and emails, and for a guard in the tutor Rules save
that refuses an office job id.

## Global Constraints

- Migration number `0138` (0137 is taken by open PR #447). Hand-written SQL plus a `_journal.json` entry; no `db:generate` catch-up bloat.
- Seed four roles: 96088431 Talent Acquisition Executive, 95977323 Strategy & Operations Excellence Executive, 95977289 People Development Specialist, 95580121 Marketing Operation & Campaign Executive; all active, `meet`, 30 minutes, 600 to 1020 (10:00 to 17:00), calendars `["kem.w@begiftededucation.com","k.waritpariya@gmail.com"]`.
- Slots: next 10 business days (not today, not a Hiring holiday, Mon–Fri), role hours, a start every 30 minutes, 12:00–13:00 left out, start after now and before the link ends, free on EVERY calendar of the role, not held by another booked staff candidate.
- A Google answer that is not complete for every calendar → no times, a message, never a guess.
- Link lives 14 days. A new link ends every older link (token `exp` must equal the stored `link_expires_at`).
- One move, up to 24 hours before the start.
- Event from admin@ (`config.connectedEmail` of tutor Hiring settings) with the role's calendars as guests; the candidate is NOT a guest. `meet` → Google Meet link; `onsite` → `config.location`.
- Emails: BeGifted shell, category "Careers", no tutor process steps, no cc, from admin@ via `createOutboundEmailSender("primary", { audience: "candidate", strictOutcome: true })`. Name "the BeGifted team".
- Every send, calendar write and booking needs `runtimeWritesAllowed()` (`HIRING_WRITES_ENABLED`, never preview).
- Access: role `admin` and (`allowedPages === null` or it lists `/hiring/staff`). A head with only `/hiring` gets 403.
- A staff role's SEEK job id may never be one of `config.seekJobs`; office applicants never touch tutor tables.
- No candidate data or secrets in fixtures (made-up names, `example.com`).

## Review Focus

1. A calendar that Google answers with `errors: [{reason:"notFound"}]` (Kem's personal calendar today) → the tab says "not readable" for that address and the booking page shows no times. Test in Task 2 (`readStaffBusy` throws) and Task 4 (view notice).
2. Two candidates confirm the same time at once → exactly one booking. Integration test in Task 4.
3. An old link after "Send new link" → refused with the expired-link message. Unit test in Task 4 (`staffLinkCurrent`).
4. A click on Send twice (or a double POST) → one email. Integration test in Task 3.
5. A move inside 24 hours or a second move → refused. Unit test in Task 1 (`canMove`).

---

### Task 1: Migration, schema and stage rules

**Files:**
- Create: `drizzle/0138_hiring_staff.sql`; Modify: `drizzle/meta/_journal.json` (idx 135, tag `0138_hiring_staff`, when `1795824000000`)
- Modify: `src/lib/db/schema.ts` (after `hiringStageEntries`)
- Create: `src/lib/hiring/staff/model.ts`, Test: `src/lib/hiring/staff/__tests__/model.test.ts`

**Interfaces (produces):**
- Tables `hiringStaffRoles`, `hiringStaffCandidates`, `hiringStaffMessages` with the spec's columns, plus `meet_url text` on candidates (the Confirmed email and a Retry need it) and status `sending` on messages (the claim that makes a send single).
- `STAFF_STAGES = ["new","invited","booked","passed","not_selected","no_show","cancelled"]`, `StaffStage`.
- `STAFF_LINK_DAYS = 14`, `STAFF_BOOKING_DAYS = 10`, `STAFF_STEP = 30`, `STAFF_LUNCH = { start: 720, end: 780 }`, `STAFF_MOVE_HOURS = 24`.
- `staffActions(row: {stage, interviewStart: Date|null, inPrescreen: boolean, seekApplicationId: string|null}, now: Date): StaffAction[]` where `StaffAction = "invite"|"newLink"|"rebook"|"cancel"|"result"`.
- `canMove(row: {stage, moved, interviewStart}, now): boolean`.
- `messageKey(candidateId: string, kind: StaffMessageKind, at: Date): string` → `staff:${id}:${kind}:${at.getTime()}`.
- `roleInputSchema`, `candidateInputSchema`, `staffActionSchema` (Zod discriminated union on `action`).

- [ ] Write `model.test.ts`: `new` in Prescreen → `["invite","cancel"]`; `new` not in Prescreen (SEEK row) → `["cancel"]`; hand-added `new` (`seekApplicationId: null`) → invite allowed; `invited` → `newLink, cancel`; `booked` before start → `rebook, cancel`; `booked` after start → adds `result`; `cancelled`/`no_show` → `newLink`; `passed` → `[]`. `canMove` false when `moved`, false at start − 23h, true at start − 25h. `messageKey` exact string.
- [ ] Run `npx vitest run src/lib/hiring/staff` → FAIL.
- [ ] Write the SQL (CHECK constraints for stage, mode, message kind/status; unique `seek_job_id`, unique `seek_application_id`, unique message `key`; index on `(role_id)`), the seed insert, the journal entry and the Drizzle tables; write `model.ts`.
- [ ] Run tests → PASS. Commit.

### Task 2: Slots, Google calendars and emails

**Files:**
- Create: `src/lib/hiring/staff/slots.ts`, `src/lib/hiring/staff/google.ts`, `src/lib/hiring/staff/emails.ts`
- Modify: `src/lib/hiring/google.ts` (export `calendarRequest`), `src/lib/hiring/email.ts` (optional `category` on `HiringEmail`, default "Tutor hiring")
- Test: `__tests__/slots.test.ts`, `__tests__/google.test.ts`, `__tests__/emails.test.ts`

**Interfaces (produces):**
- `staffSlots(dates: string[], busy: {start: Date; end: Date}[], now: Date, role: {minutes, dayStartMinute, dayEndMinute}, until?: Date): {date, start, end}[]` (uses `instant` from `../model`).
- `readStaffBusy(owner: string, calendars: string[], from: Date, to: Date, db): Promise<{start,end}[]>`: one freeBusy call with all calendars; throws `HiringError(502, "Google did not return <email>.")` unless every calendar is present, has no `errors`, and has a `busy` array.
- `staffCalendarStatus(owner, calendars, db): Promise<{email: string; readable: boolean; reason: string|null}[]>` (never throws; a failed request marks all unreadable).
- `writeStaffEvent(owner, eventId, input: {title, description, start, end, guests: string[], meet: boolean, location: string}, db): Promise<{meetUrl: string|null}>` (GET first: existing → returns its Meet link, so a Retry never makes a second event; POST `sendUpdates=all`, `conferenceDataVersion=1` for Meet); `moveStaffEvent(owner, eventId, start, end, db)` (PATCH, `sendUpdates=all`); `deleteStaffEvent(owner, eventId, db)` (DELETE, 404/410 = done).
- `staffInviteEmail({name, role, mode, minutes, link, closes, rebook?})`, `staffConfirmedEmail({name, role, start, end, mode, meetUrl, location, moveLink|null})`, `staffMovedEmail(...)`, `staffCancelledEmail({name, role, start})`, each → `{subject, text, html}` via `hiringEmail({... category: "Careers"})` with no `process`.

- [ ] Write tests: slots for one date with busy 14:00–14:30 on one calendar → 10:00…16:30 starts except 12:00, 12:30, 14:00 (30-min interviews, end ≤ 17:00); nothing ≤ now; nothing ≥ `until`. `readStaffBusy` with a mocked `fetch` where the second calendar has `errors:[{reason:"notFound"}]` → throws; both complete → merged busy. Emails: html contains "Careers" and not "Tutor hiring" and not "How our process works"; Invite text holds the link and the close date; Confirmed holds the Meet link.
- [ ] Run → FAIL. Implement. Run → PASS. Commit.

### Task 3: Staff service: tab view, actions, single-send log, import

**Files:**
- Create: `src/lib/hiring/staff/service.ts`, `src/lib/hiring/staff/access.ts`
- Test: `__tests__/access.test.ts`, `__tests__/staff.integration.test.ts`

**Interfaces (produces):**
- `requireStaffHiringAdmin(): Promise<string>` (401 / 403 "Staff hiring access is required.").
- `staffDashboard(db, now): Promise<{calendars: {email, readable, reason}[], roles: (role & {candidates: CandidateRow[]})[]}>` where each candidate carries `actions` and its messages' latest status.
- `staffAction(input: StaffActionInput, actor: string, db, now)` handling `invite` (one id or a whole `roleId`), `newLink`, `rebook`, `cancel`, `result`, `retry`, `saveRole`, `addCandidate`.
- `sendStaffMessage(db, {key, candidateId, kind, to, email})`: insert `pending` on conflict do nothing; claim `pending|failed → sending`; send with `idempotencyKey: key`; `ScheduleEmailRejection` → `failed`, any other error → `uncertain` (never retried by itself); success → `sent`.
- `staffLink(candidateId, expires): string` (`/hiring/book/{bookingToken(id,"staff-interview",expires)}` on `teacherEmailPublicBaseUrl()`).
- `saveStaffPrescreen(db, seekJobId, reads: {applicationId,name,email,phone}[], seenIds: string[]): Promise<{added: number}>`: inserts new rows (`stage new`, `in_prescreen true`), sets `in_prescreen = (id in seenIds)` for the role's SEEK rows.

- [ ] Write `access.test.ts` (mock `@/lib/auth`): no session → 401; head `allowedPages:["/hiring"]` → 403; `["/hiring/staff"]` → ok; `null` → ok; non-admin → 403.
- [ ] Write `staff.integration.test.ts` (mock outbound sender + Google): sending the same key twice calls `sendEmail` once; an uncertain send is not resent by a second call; a rejection becomes `failed` and the next call sends; `addCandidate` with a tutor SEEK id role is refused at `saveRole`; `invite` writes `invited`, `link_expires_at = now + 14d`; `saveStaffPrescreen` marks a row not seen as `in_prescreen = false`.
- [ ] Run → FAIL. Implement. Run → PASS. Commit.

### Task 4: Booking through `/hiring/book/[token]`

**Files:**
- Modify: `src/lib/hiring/model.ts` (append `"staff-interview"` to `tokenKindSchema`, LAST, so the index of older kinds holds)
- Create: `src/lib/hiring/staff/booking.ts`
- Modify: `src/app/api/hiring/book/[token]/route.ts`, `src/components/hiring/booking.tsx`
- Test: `__tests__/booking.test.ts`, extend `staff.integration.test.ts`

**Interfaces (produces):**
- `staffLinkCurrent(row: {linkExpiresAt: Date|null}, exp: number): boolean`.
- `staffView(token, db, now)`: `{kind:"staff", role, mode, location|null, minutes, enabled, slots, call: {start,end}|null, canMove, notice}`; notice when the link is old, the stage is closed, writes are off, a calendar cannot be read, or no times.
- `bookStaff(token, body: {start, move?: boolean}, db, now)`: fresh Google read outside the transaction; in the transaction `select … for update` on the candidate and `pg_advisory_xact_lock(hashtextextended('hiring-staff-interview',0))`; re-check stage, link, move rule and slot (Google busy + other booked staff candidates); save; after commit write or move the event, then send Confirmed / Moved. A failure after save is stored (`calendar_error` / message `failed`) and the booking stays.

- [ ] Write `booking.test.ts`: `bookingToken(id,"staff-interview",exp)` round-trips with `readBookingToken`; `tokenKindSchema.options.indexOf("call")` unchanged (6); `staffLinkCurrent` false for an older `exp`.
- [ ] Extend integration: two parallel `bookStaff` on the same start → one fulfilled, one `HiringError 409`; a second candidate cannot see the first one's time; move after `moved` → 409.
- [ ] Run → FAIL. Implement; in `CallBooking` treat `kind === "staff"` like contract for the phone (no phone field) and show "Video call: 30 minutes on Google Meet with the BeGifted team" or the office address; `BookingShell` title "Book your interview". Run → PASS. Commit.

### Task 5: Page `/hiring/staff`, API route, links

**Files:**
- Create: `src/app/(app)/hiring/staff/page.tsx`, `src/app/api/hiring/staff/route.ts`, `src/components/hiring/staff-hiring.tsx`
- Modify: `src/components/hiring/dashboard.tsx` (a "Staff hiring" link for full-access admins)

- [ ] Route: `GET` → `staffDashboard`; `POST` → `requireSameOrigin`, `staffActionSchema.parse`, `staffAction`, return the new dashboard. Errors through `hiringError`.
- [ ] Page: async Server Component, `requireStaffHiringAdmin` (401 → `/login?callbackUrl=%2Fhiring%2Fstaff`, 403 → "Staff hiring access is required."), passes the dashboard to the client shell in `<Suspense>`.
- [ ] Client: calendar status line (✓ readable / ✗ not readable + "No times are offered until every calendar is readable."), one section per role (title, SEEK link, counts, settings line, Edit form, "Send invite to all N"), candidate table with the actions from `actions`, Result select + note, Retry when `calendarError` or a failed message, "Add a candidate by hand", "Add a role", link "← Tutor hiring". Every Send asks `confirm()` first.
- [ ] Typecheck + eslint on the new files. Commit.

### Task 6: Mac worker Prescreen import

**Files:**
- Modify: `scripts/hiring-seek.ts` (`walkSeek(..., only?: string[])`, `readContact`, `importStaffPrescreen(profile, jobId, known: Set<string>)`), `scripts/hiring-worker.ts` (own guarded block after the tutor block)

- [ ] `walkSeek` skips a folder not in `only` when `only` is given; the tutor callers pass nothing.
- [ ] `importStaffPrescreen` walks `["Prescreen"]`, records every id seen, opens the panel only for unknown ids (pause `SEEK_PAUSE_MS` between panels), closes it, returns `{reads, seen}`; a read with no email is skipped (cannot be invited).
- [ ] Worker: after the tutor try/catch, `try { for each active staff role … saveStaffPrescreen } catch { console.error(name only) }`; it runs while tutor Hiring is paused or the Claude check fails; in `--once` the tutor error is re-thrown after the staff block.
- [ ] Typecheck. Commit.

### Task 7: Checks, review, release

- [ ] `npx vitest run src/lib/hiring src/components/hiring src/app/api/hiring`; integration `npx vitest run --project integration src/lib/hiring` compared with `main`; `npm run typecheck`; eslint on changed files.
- [ ] code-reviewer agent → fix → verifier agent.
- [ ] Re-run `tmp/q/probe-cal.ts`, report, delete `tmp/q/`.
- [ ] Push, draft PR with release steps, update `TASKS.md` and memory `hiring-staff-roles.md`.
