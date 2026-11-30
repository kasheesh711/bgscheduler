# Staff hiring (non-tutor roles): design

Date: 30 November 2026. Owner: Kevin. Status: approved by Kevin on 30 November 2026 ("Kem shares with admin@", then "could we
start"). The defaults under "Claude's calls" apply until Kevin changes one.

## Intent

BeGifted also hires office staff through SEEK. Kevin's boss already filters those applicants in SEEK. Today nothing in
BGScheduler handles them: the Hiring page is built for tutors (subjects, paper test, mock teaching, AI scores).

Kevin's request, 30 November 2026:

1. The boss has already filtered the pre-screen candidates.
2. These candidates book an interview with Kem. The calendar invite goes to `kem.w@begiftededucation.com` and
   `k.waritpariya@gmail.com`. The page offers only the times when Kem is free.
3. Every email has the BeGifted style.
4. A separate hiring tab, apart from the tutor one.

## What exists today (checked 30 November 2026)

SEEK employer account, open ads (read from the account, nothing clicked):

| SEEK ad | Job id | Posted by | Applications | In "Prescreen" |
|---|---|---|---|---|
| Talent Acquisition Executive | 96088431 | Kem W. | 84 | 0 |
| Strategy & Operations Excellence Executive | 95977323 | Kem W. | 106 | 9 |
| People Development Specialist | 95977289 | Kem W. | 113 | 2 |
| Marketing Operation & Campaign Executive | 95580121 | Nattharon B. | 185 | 1 |
| Academic Tutors (Multiple Subjects) | 95633167 | Nattharon B. | 384 | (tutor flow, already in Hiring) |

Reading: "filtered pre-screen candidates" = the SEEK **Prescreen** folder of each ad. That is 12 people today.
The Shortlist, Interview and Offer folders of the four ads are empty.

Calendars: the system's Google account (`admin@begiftededucation.com`) can read free/busy for
`kem.w@begiftededucation.com`. It cannot read `k.waritpariya@gmail.com` (Google answers "notFound"): that calendar is
not shared with admin@. It is shared with Kevin's own Google account (free/busy only), but the system does not read
calendars as Kevin.

Kevin's decision, 30 November 2026: admin@ reads both calendars, so Kem shares her personal calendar with admin@.
Kevin's Google account is not used for calendar reads. Kevin said the same evening that Kem had shared it; a check at
22:45 (Bangkok) still got "notFound" for admin@, so the share must be checked again before the first invite.

Tutor Hiring: an office ad must NOT go into the tutor job list (`seekJobs`). The worker would score those people as
tutors, send tutor emails and write them to the tutor tracker sheet. The tutor outbox, stages and settings are bound to
tutor candidates.

## Goals

- Staff see the boss's filtered candidates for each office ad in one tab.
- One click sends a BeGifted-styled invite with a booking link.
- The candidate picks a time that is free on both of Kem's calendars. Kem gets a calendar invite at both addresses.
- The candidate gets a styled confirmation. Staff can cancel or send a new link, and can record the result.

## Non-goals (first version)

- No AI scoring, no questionnaire, no test for office roles.
- No offer letter or contract step. The tab records the result only (Passed, Not selected, No-show). No result email.
- No automatic sending. A person presses Send (one candidate, or all). Reason: the first sends go to real people.
- No résumé copy in BGScheduler. The tab links to the SEEK ad. Kem already works in SEEK.
- No change to the tutor flow, its settings or its emails.

## Anti-goals

- An office applicant must never receive a tutor email or a tutor score.
- A time must never be offered unless BOTH calendars were read and both are free (fail closed).
- Heads of department (who have Hiring access for tutor mocks) must not see office applicants.

## Approaches

**A. Own tables for staff hiring, shared parts reused (chosen).** New tables hold roles, candidates and sent messages.
The booking link, the Google calendar reader, the calendar event writer and the BeGifted email shell are reused. The
tutor worker cannot touch these rows. Cost: one migration and a new page. This is the only way that keeps the two
flows apart.

**B. Put office applicants in the tutor tables with a "track" field.** Less new code at first. But every tutor query,
queue, follow-up and email would need a guard, and one missed guard sends a tutor email to an office applicant. The
tutor settings format is strict, so an older Mac worker would stop on a new key. Rejected.

**C. No build: a Google Calendar appointment page for Kem and emails by hand.** Zero code. But the emails are not
BeGifted-styled, there is no tab, and Kevin already chose "booking built in BGScheduler" for tutor calls
(12 November 2026). Rejected.

## Design

### Data (one migration)

- `hiring_staff_roles`: one row per SEEK ad. `seek_job_id` (unique), `title`, `active`, interview settings:
  `mode` (`meet` or `onsite`), `minutes`, `day_start_minute`, `day_end_minute`, `calendars` (addresses whose free/busy
  must be read and free) and `guests` (addresses that receive the Google invite). The migration seeds the four ads above:
  active, Google Meet, 30 minutes, 10:00 to 17:00, calendars = `kem.w@begiftededucation.com`, guests = Kem's two
  addresses (see "Changes after approval").
- `hiring_staff_candidates`: one row per application. `role_id`, `seek_application_id` (unique, null for a person added
  by hand), `name`, `email`, `phone`, `in_prescreen`, `stage`, `invited_at`, `link_expires_at`, `interview_start`,
  `interview_end`, `moved`, `calendar_event_id`, `calendar_error`, `result_note`, `revision`.
  Stages: `new` → `invited` → `booked` → `passed` / `not_selected` / `no_show`. Also `cancelled` (staff stopped it).
- `hiring_staff_messages`: the send log. `key` (unique, so one email is never sent twice), `candidate_id`, `kind`
  (`invite`, `confirmed`, `moved`, `cancelled`), `to_email`, `subject`, `status` (`pending`, `sent`, `failed`,
  `uncertain`), `error`, `sent_at`.

### SEEK import (Mac worker)

A new step in the worker cycle, after the tutor import. For each active staff role it opens only the **Prescreen**
folder of that ad and reads name, email, phone and application id for cards it has not stored. It clicks nothing that
changes SEEK. After a complete read of the folder, a stored candidate who is no longer in Prescreen gets
`in_prescreen = false`; the tab shows that, and Send skips that person.

`walkSeek` gets one optional argument: the folders to open. The tutor import does not pass it, so it does not change.

The step is its own guarded block in the worker. It runs when a staff role is active, also while tutor Hiring is paused
or the tutor AI sign-in check fails. An error in it is logged and does not stop the tutor cycle.

### The tab

Page `/hiring/staff` ("Staff hiring"). The Hiring page gets a link to it, and it has a link back ("Tutor hiring").
Access: an admin with full access, or an admin whose allowed pages list `/hiring/staff`. An admin with only `/hiring`
(the heads) is refused.

Sketch:

```
Staff hiring                                   [Tutor hiring →]
Kem's calendars:  kem.w@… ✓ readable   k.waritpariya@gmail.com ✗ not shared
                  No times are offered until both are readable.

Strategy & Operations Excellence Executive   SEEK 95977323   9 to invite · 0 invited · 0 booked
  Google Meet · 30 min · Mon–Fri 10:00–17:00 · Kem (2 calendars)   [Edit]   [Send invite to all 9]
  Name            Email             Stage      Interview            Action
  A. Example      a@example.com     New        —                    [Send invite]
  B. Example      b@example.com     Booked     Tue 2 Dec 14:00      [Cancel] [Result ▾]
People Development Specialist                SEEK 95977289   2 to invite …
Marketing Operation & Campaign Executive     SEEK 95580121   1 to invite …
Talent Acquisition Executive                 SEEK 96088431   0 to invite
                                                             [Add a candidate by hand]
```

Actions:

- Send invite: one candidate, or all `new` rows of a role that are still in Prescreen.
- Send new link: for `invited` (also after the link closed), `cancelled` and `no_show`. The stage becomes `invited`, every
  older link stops working, and the one move is available again.
- Ask to rebook: for `booked`, when Kem cannot keep the time. The calendar event is removed, the stage becomes
  `invited`, and the candidate gets a styled email with a new link.
- Cancel: for `invited` (the link closes, no email) and `booked` (the event is removed, the Cancelled email is sent).
  The stage becomes `cancelled`.
- Record result: for `booked` after the start time: Passed, Not selected or No-show, with a note.
- Edit role settings. Add a role (SEEK job id and title; an id in the tutor job list is refused).
- Add a candidate by hand (name, email, role): for the first test and for people found outside SEEK.
- Retry: when the calendar event or an email failed.

### Booking

- The invite holds a link: `/hiring/book/{token}`, the same public page the tutor flow uses, with a new link kind
  `staff-interview`. The link lasts 14 days.
- Times: the next 10 business days (not today, not a holiday from Hiring rules), the role's hours, a new start every
  30 minutes, 12:00 to 13:00 left out. A time is shown only when it is free on every calendar of the role and no other
  staff candidate holds it. If Google does not return a complete answer for every calendar, the page shows no times and
  says so. The tab shows the same warning.
- On Confirm the page reads Google again, then saves the booking under a lock, so two people cannot take one time.
- Then it creates one Google Calendar event from admin@ with the role's calendars (Kem's two addresses) as guests. With
  `meet`, the event has a Google Meet link. With `onsite`, it has the office address from Hiring rules.
- The candidate is NOT a Google guest. Google's own invitation, update and cancel emails are plain, and one setting
  covers all guests. So the candidate gets the time and the Meet link only in the styled emails, and Kem gets Google's
  invite. The Confirmed email is sent after the event exists, because it carries the Meet link.
- The candidate can move the interview once, to another free time, up to 24 hours before it starts.
- If the calendar event or the email fails after the booking is saved, the booking stays. The tab shows the error and a
  Retry button.

### Emails

All use the BeGifted email shell that the tutor emails use (same logo, photo, colours, footer), with the category line
"Careers" and without the tutor five-step process. They go from admin@ through the same Gmail sender. No cc.

- Invite: role, what the interview is (30-minute Google Meet video call, or at the office), a button to pick a time,
  the date the link closes.
- Confirmed: date and time (Bangkok), Meet link or address, a link to move it once.
- Moved: the new time.
- Cancelled: sent when staff cancel a booked interview.

The emails name "the BeGifted team", not a person.

### Switches and safety

- Sends and writes follow the existing `HIRING_WRITES_ENABLED` rule (never from a preview build).
- A candidate row with `stage` past `booked`, or `cancelled`, cannot book or move.
- The message key makes each email single-send. An unclear Gmail answer is stored as `uncertain` and is not retried by
  itself (the tutor rule).

## Release steps (each needs Kevin)

1. No longer needed (free times from Kem's work calendar only). Only if Kevin wants both calendars checked: Kem shares
   her personal calendar with `admin@begiftededucation.com` ("See only free/busy"), and the role's `calendars` gets it.
2. Apply the migration to production.
3. Merge. Vercel deploys.
4. Update the Mac worker, so the Prescreen folders are imported.
5. Test: add Kevin by hand as a candidate, send the invite, book, move, cancel.
6. Press "Send invite to all" for each role.

## Claude's calls (Kevin did not state these; change any of them)

- "Filtered" = the SEEK Prescreen folder.
- All four office ads use Kem's two calendars. The calendars and the interview format are settings on each role.
- Defaults: Google Meet, 30 minutes, Monday to Friday, 10:00 to 17:00, lunch 12:00 to 13:00 left out, 10 business days.
- A person presses Send; nothing is sent by itself.
- Result is recorded without an email. No résumé copy.
- Heads cannot open the tab.
- The candidate is not a guest on the Google event (keeps every candidate email in the BeGifted style). The cost: the
  time is not put in the candidate's own calendar by Google.
- The office import runs while tutor Hiring is paused.
- "Send new link" and "Ask to rebook" rules as listed under The tab.

## Changes after approval (Kevin, 30 November 2026, about 23:00)

These replace the parts of the design above that say otherwise.

1. **Calendars.** Free times come from Kem's work calendar (`kem.w@begiftededucation.com`) only. The invite goes to both
   of her addresses. So a role has two lists: `calendars` (must be free) and `guests` (get the Google invite). Kem's
   share of her personal calendar is no longer a release step.
2. **Candidates.** The boss's filter is Kem's sheet "BeGifted Recruitment Pipeline", rows marked passed (78 people on
   30 November), not the SEEK Prescreen folder. The sheet is a one-time source. A private JSON list (kept outside the
   repo) is loaded once with `scripts/hiring-staff-import.ts <file> [--write]`. There is no Mac worker change and no
   sheet read in product code. A full ATS on Kem's criteria is a later, separate project.
3. **No "Add a role".** The four seeded roles are edited only.
4. **One invite per person.** A person in two roles (same email) is invited once.

## Left to the builder

File layout under `src/lib/hiring/staff/`, the exact column types, the page components, test names. The plan lists them.
