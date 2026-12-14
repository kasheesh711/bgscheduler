# Staff hiring tracking: hill-climb plan (1 Dec 2026)

Goal: on `/hiring/staff`, three people see the state of each campaign (office role) at a glance. The work is read-only
tracking. It sends nothing new and stores nothing new. Every figure comes from the three staff tables and the calendar
read that the tab already makes.

## 1. The three users

| User | Question | Must see at a glance |
|---|---|---|
| Kevin (owner) | Is each campaign moving? | Per role: people, invited, booked, interviewed, passed. People not booked and how many are late. Free interview times left against people still to book. Sends that failed. |
| Kem (interviewer) | Who do I meet, and what did I decide? | Today and the next days in time order, with the Meet link. Interviews that started and have no result. The results given, with the note. |
| Aya (follow-up) | Who do I call? | Invited people with no booking: days since the invite, the day the link ends, phone and email. People 3+ days late. Links that end in 2 days or ended. Invites that failed or are not confirmed. |

## 2. Method

1. A no-write harness: `node scripts/dev/verify-staff-hiring.mjs <folder>` (Node 24). It renders the real tab in Chrome
   with made-up people (`src/components/hiring/__tests__/staff-fixture.ts`), a fixed clock (Thu 3 Dec 2026, 09:30
   Bangkok) and no database. The page's POST gets a 503 from the harness and is recorded.
2. Screenshots at 1440×900, 390×844 and 320×568: the first screen and the full page, and a word count per screen.
3. A scorer that did not write the code (a fresh agent each round) answers the scripted tasks from the screenshots
   only, then scores the rubric. It gets the answer key only after it wrote its answers.
4. Defects go on a separate list (`output/staff-tracking-hillclimb/defects.md`, not committed), so one new edge case
   does not hold a score down.
5. Rounds: change, capture, score. Target 90+. Stop: two rounds with a gain below 5 points, or 02:45 Bangkok.

## 3. Rubric (100 points)

### A. Scripted tasks (70 points, 7 each)

Pass rule for each task: 7 = the right answer is readable on the 1440 first screen or after one scroll, with at most
one click, and the 390 screen gives the same answer with no sideways scroll. 4 = right answer, but the reader must
count rows, open more than one section, or the phone screen needs sideways scroll. 0 = wrong, or not on the screen.

| # | Task | For | Answer in the made-up data |
|---|---|---|---|
| T1 | Invited → booked → interviewed → passed for Strategy & Operations | Kevin | 12 people: 10, 5, 2, 1 |
| T2 | How many invited people of Strategy & Operations have no booking 3 days after the invite? | Kevin, Aya | 3 |
| T3 | Who does Kem meet tomorrow, in time order? | Kem | 10:00, 10:30, 13:00, 14:00, 15:00 (5 people) |
| T4 | Who does Kem meet today from now on? | Kem | 10:00, 14:00, 16:00 |
| T5 | Which interview has started and has no result? | Kem | 1 (Talent Acquisition, Wed 2 Dec 15:00) |
| T6 | Which sends failed or are not confirmed? | Kevin, Aya | 3: one failed invite, one invite not confirmed, one calendar event |
| T7 | How many free interview times are left, against people still to book? | Kevin | 58 free times to Thu 17 Dec; 16 still to book; 6 to invite |
| T8 | Whose link ends within 2 days, and whose has ended? | Aya | 2 end soon (4 Dec, 5 Dec); 1 ended (2 Dec) |
| T9 | Which results were given, and with which note? | Kem | 5 passed, 2 not selected, 1 no-show; notes shown |
| T10 | Is the paused test role apart from the real roles? | Kevin | Yes: not in any count; under "Paused roles (1)" |

### B. Quality (30 points)

| # | Criterion | Points | 10 (or 5) means |
|---|---|---|---|
| Q1 | Words | 10 | Said once. No sentence explains a label. The 1440 first screen answers T1, T6 and T7. Word count of the full tab at or below the baseline for the same data. |
| Q2 | Phone | 10 | At 390 and 320: no sideways scroll of the page, text 12 px or larger, tap targets 44 px for the filters, order of sections useful for a person on a phone. |
| Q3 | States | 5 | No people, a calendar that cannot be read, sending switched off, no free times: each says what it means in one line. |
| Q4 | Actions kept | 5 | Send invite, Send invite to all, Send new link, Ask to rebook, Cancel, Retry, Save result, Edit and Add a candidate still work as before (the harness records the POST). |

## 4. Rounds

| Round | Change | Score |
|---|---|---|
| 0 | Baseline: the tab as PR #450 made it | see the PR |
| 1 | Campaigns funnel with free times, Interviews by day, To follow up with filters, problems first, role filter, paused roles apart | see the PR |
| 2+ | The scorer's defect list, the largest loss first | see the PR |

## 5. Not in this climb

- No new message of any kind (no reminder, no automatic send).
- No new table or column.
- No change to the tutor Hiring flow.
- No per-interviewer split of free times: all active roles share one interviewer now.
