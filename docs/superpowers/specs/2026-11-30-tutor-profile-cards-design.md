# Tutor profile cards in Canva — design

Date: 30 November 2026. Owner: Kevin (product). Status: draft for Kevin's approval.

## Why

Each new tutor needs a BeGifted profile card: the orange 1920 × 1920 card with name, education, Experience, Academic Achievement, Subject and Curriculum. Natcha (marketing) posts these cards. Today a person types each card by hand in Canva. Kevin wants the system to make the card when a tutor joins, so that Natcha only adds the photo, checks the facts and posts it.

## Goals

1. When HR marks a tutor's contract as signed, the system makes that tutor's card in Canva without a person.
2. The card looks exactly like the existing cards in the Canva design "Updated Tutor Profile" (same fonts, logo, boxes, colours).
3. The card has a "Tutor photo (place here)" box where the photo goes.
4. The card goes into a Canva folder that is shared with Natcha.
5. The facts come only from the tutor's résumé and the onboarding form.

## Non-goals

- No photo work. Natcha adds the photo.
- No posting to social media.
- No change to the 139-page "Updated Tutor Profile" design. The system copies from it; it never edits it.
- No second review step in the app. Natcha checks the facts in Canva before she posts.

## Anti-goals (a failure even if it works)

- A fact on the card that is not in the résumé or the form (an invented degree, score or award). Parents see these cards.
- A card that does not look like the other cards (another layout, font or brand). The spike on 30 November showed that Canva's AI "create design" tool does this; do not use it.
- Text that runs out of its box.
- A card that stops silently. If a card fails, a person must know.

## Decisions made with Kevin (30 November 2026)

- **When:** after the tutor submits the onboarding form, so the extra facts are on the card.
- **Trigger:** only when a tutor reaches contract signing (HR clicks "signed" on the onboarding record). No timed polling for cards. (Kevin, 30 Nov: "only if there's a tutor that has passed all the way through to contract signing".)
- **Route:** copy a real card page in Canva and replace its text (the "copy and edit" route). Kevin saw and approved the spike result for Kru Kanoon (the Kanoon spike card in Canva).
- **Sharing:** a Canva folder shared with Natcha. Canva's tools cannot share a design with an email address.
- **Subjects:** passed subjects only (Kevin, 30 Nov).
- **Curriculum:** from the tutor's test results (Kevin, 30 Nov: "from their test results").
- **Backfill:** none. Only tutors signed after launch get an automatic card (Kevin, 30 Nov).
- **Fallback if the Mac run cannot use Canva (R1):** a Claude desktop scheduled task (Kevin, 30 Nov). It checks for `pending` rows on a timer; Kevin accepted the timer for this fallback only.

## Approaches considered

| Approach | Result | Why not chosen / chosen |
|---|---|---|
| HTML card, then Canva "create design" from the PDF (MCP) | Spike 30 Nov: Canva's AI redesigned it (navy card, invented "EduExcellence" brand). | Rejected: wrong look. |
| HTML card, then Canva import API from the website | Faithful PDF import, runs on Vercel with no Mac. | Not chosen: PDF imports split text into lines and swap fonts; Natcha edits poorly. Needs a Canva developer app. |
| Canva template fill (autofill) | Fills labelled boxes from data. | Not chosen now: plan gating is unclear; boxes are fixed, so empty sections stay. |
| **Copy a real card page and edit its text (Canva MCP, run by Claude)** | Spike 30 Nov: exact look, real Canva text. | **Chosen.** Needs a Claude run on the Mac, because only a Claude session can use the Canva connector. |

## How it works

### 1. Extra facts on the onboarding form

Add one optional field to the onboarding form (`src/components/hiring/onboarding-form.tsx`, schema `onboardingIntake` in `src/lib/hiring/onboarding.ts`):

- Label: "Test scores, awards or teaching experience for your BeGifted profile (optional)".
- Free text, up to 1,000 characters. Optional, so existing intakes stay valid.
- Help line: "BeGifted shows these on your tutor profile. Write only facts you can prove."

### 2. A job row when the contract is signed

New table `hiring_profile_cards` (one row per candidate):

- `candidate_id` (primary key, references `hiring_candidates`)
- `status`: `pending` | `running` | `made` | `failed`
- `canva_design_id`, `canva_edit_url` (set when made)
- `facts` (jsonb): the exact facts the card used, for audit
- `error` (text), `attempts` (int), `created_at`, `updated_at`

In `updateOnboarding` (action `signed`), insert a `pending` row in the same transaction. Do nothing if a row exists. This is the only trigger.

### 3. The Mac worker starts a Claude run only when there is a pending row

The hiring worker on Kevin's Mac (`com.begifted.hiring` launchd job) already runs on a cycle. Add one cheap check: is there a `pending` row (or a `failed` row with fewer than 3 attempts)? If no, do nothing. If yes, mark it `running` and start one headless Claude run (`claude -p` with a fixed prompt file in the repo) for that one candidate.

The check is one database query, so it costs nothing when no contract is signed. Claude (and the subscription) is used only when a card is due.

### 4. The Claude run makes the card

The prompt file tells Claude to do these steps for one candidate:

1. Run `scripts/hiring/profile-card.mts facts <candidateId>`. It prints the résumé text (`profile_text`), ticked subjects, paper-passed subjects, onboarding intake (preferred name, extra facts), and the starter card to use.
2. Write the card text from those facts only. Rules:
   - Name: "Kru " + preferred name from the onboarding form.
   - Up to 2 education lines (degree + institution). Highest first.
   - Experience: 1 to 3 sentences, at most 170 characters, or none.
   - Achievement: up to 3 bullets, each at most 40 characters, or none.
   - Subject: passed subjects only (`paper_passed_subjects`, plus a `paper_waiver` subject). Never a ticked subject without a pass.
   - Curriculum: from the paper levels passed in those subjects (`hiring_paper_results` marks via `computeSheet`, or `history.levels` for tracker results). Map: Key Stage 3 → "Key Stage", IGCSE / GCSE → "IGCSE", AS / A-Level → "A-Level", IB SL / HL → "IB", AP → "AP"; drop "Other". Show every level up to the highest passed level, as `canTeachUpTo` treats a higher pass as cover for lower levels (Claude's call).
   - If there is no passed subject or no passed level, do not make a card: mark the row `failed` with "No passed paper on record" so Kevin hears about it. This failure does not retry.
   - If a fact is unclear, leave it out. Never add a fact that is not in the input.
3. Copy the starter card page (Canva `copy-design` with one page), fill the text with `find_and_replace_text` per text run, so the white/blue styling stays.
4. Replace the photo with the placeholder box (or use a starter card that already has it, see section 5).
5. Read the result back. If any text box is taller than its cream box, shorten and retry once. If it still overflows, mark `failed` with the reason.
6. Save, set the title "Kru <name> – tutor profile", and move it to the shared folder.
7. Run `scripts/hiring/profile-card.mts done <candidateId> <designId> <editUrl> <factsJson>`, or `failed <candidateId> <reason>`.

### 5. Starter cards (one-time setup)

Make one Canva design "Tutor Card Starters" with 4 pages copied from "Updated Tutor Profile", each with the photo replaced by the placeholder box:

| Page | Shape | Copied from |
|---|---|---|
| 1 | Experience + Achievement | Kru Sunday (deck page 107) |
| 2 | Achievement only | Kru Mek (Biology) |
| 3 | Experience only | Kru Art |
| 4 | No boxes (education only) | Kru Tito or Kru Calvin |

The script picks the page from what facts exist. The design id and page numbers go into env vars (`HIRING_CARD_STARTER_DESIGN_ID`, `HIRING_CARD_FOLDER_ID`).

### 6. Where people see it

On the onboarding record in the Hiring page, one line: "Profile card: waiting / made (Open in Canva) / failed (reason)". A failed card after 3 attempts also sends one LINE message to Kevin through the existing hiring LINE path.

## One-time steps for Kevin

1. In Canva, create a folder "Tutor Profiles" and share it with Natcha (marketing) (Can edit).
2. Approve the starter-card design (built by Claude from the deck).
3. Confirm the headless Claude run can use the Canva connector (see risk R1).
4. Approve the migration for `hiring_profile_cards` before merge.

## Acceptance examples

1. HR marks a new tutor's contract signed (passed Biology at IGCSE and A-Level, has experience and awards). Within one worker cycle, a card "Kru <name> – tutor profile" is in the Tutor Profiles folder, using starter page 1, with Subject "Science | Biology" and Curriculum "Key Stage | IGCSE | A-Level", and the Hiring page shows "made" with a link.
2. A tutor with no experience and no awards gets starter page 4 and no empty boxes.
3. A tutor whose extra facts make the Achievement text overflow: the run shortens once; if it still overflows, the row is `failed` with "Achievement text too long" and Kevin gets one LINE message.
4. No contract signed: the worker makes zero Claude runs.
5. HR clicks "signed" twice: one row, one card.
6. A tutor hired with no passed paper on record: no card; row `failed` ("No passed paper on record"); Kevin gets one LINE message.

## Risks

- **R1 — checked 30 Nov 2026, passed:** `claude -p` (CLI 2.1.325) on Kevin's Mac called `mcp__claude_ai_Canva__search-designs` with `--allowedTools` and `--permission-prompts none` and found the Kanoon spike card. `CANVA_TOOL_PREFIX` = `mcp__claude_ai_Canva__`. Original risk: a headless `claude -p` run on the Mac may not see the claude.ai Canva connector. Test this before any other build step. If it does not, use a Claude desktop scheduled task (Kevin's choice) that reads `pending` rows with the same facts script and the same prompt.
- **R2:** the Mac must be awake and the Claude login must be valid. The nightly audit outage in October 2026 came from an expired Claude login. The `failed` status and LINE message make this visible.
- **R3:** Canva's edit tool marks edits "unverified". The run must read back each card before saving.
- **R4:** the repo is public. Do not commit résumé text, card facts or Canva links to the repo.

## Calls made in writing (Claude, 30 Nov; Kevin can overrule)

- **No remake.** A `made` row is final. Natcha corrects a wrong fact by hand in Canva. Only `failed` rows retry (up to 3 attempts).
- **Extra facts must be in before signing.** The form locks when the contract is signed (existing rule in `submitOnboarding`), and the card is made at that point. HR asks the tutor to fill the optional field before signing. No change to the lock.
- **Stuck runs.** A `running` row older than 1 hour goes back to `pending` (counts as an attempt).
- `scripts/hiring-worker.ts` already runs headless Claude through `runClaude` (feedback autowriter). Reuse it.

## Left to the builder

- Exact prompt wording and the facts script output format.
- How the worker passes the candidate id to Claude, and the run timeout.
- Test plan: unit tests for the trigger (one row per candidate, signed twice), the facts script, and the starter-page choice.
