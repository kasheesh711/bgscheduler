# Tutor Profile Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When HR records a signed contract, the Mac hiring worker starts one Claude run that copies a starter card in Canva, fills it from the tutor's résumé, test results and onboarding form, and puts it in the folder shared with Natcha.

**Architecture:** The "signed" action inserts a `pending` row in a new table `hiring_profile_cards`. The hiring worker (`scripts/hiring-worker.ts`, launchd `com.begifted.hiring`) checks that table each cycle; only when a row is due does it spawn `claude -p` with the Canva connector tools and one Bash command (the card script). Deterministic rules (which subjects, which curricula, text limits, which starter page) live in a pure TypeScript module; Claude only writes wording and drives Canva.

**Tech Stack:** Next.js 16, Drizzle 0.45 + Postgres (migration `0137`), Vitest (unit + Testcontainers integration), Claude Code CLI (subscription, no API key), Canva connector (claude.ai MCP).

**Spec:** `docs/superpowers/specs/2026-11-30-tutor-profile-cards-design.md`

## Global Constraints

- Trigger: only the onboarding action `signed`. No timed polling for cards except the R1 fallback (Claude desktop scheduled task).
- Subjects: passed subjects only (`paper_passed_subjects` plus `paper_waiver.subject`). Never a ticked subject without a pass.
- Curriculum: from paper levels passed. Map Key Stage 3 → "Key Stage", IGCSE / GCSE → "IGCSE", AS / A-Level → "A-Level", IB SL / HL → "IB", AP → "AP"; drop "Other"; show every level up to the highest passed.
- No passed subject or no passed level → no card, status `failed`, error "No passed paper on record", no retry.
- Text limits: name "Kru " + preferred name; education ≤ 2 lines; experience ≤ 170 characters or none; achievements ≤ 3 bullets, each ≤ 40 characters, or none.
- Never invent a fact. Natcha checks in Canva; no in-app review step.
- No backfill. No remake of a `made` card. Failed cards retry up to 3 attempts; `running` older than 1 hour returns to `pending` and counts as an attempt.
- Never edit the Updated Tutor Profile deck in Canva. Never use Canva `create-design` (AI redesign).
- Repo is public: no résumé text, card facts or Canva links in commits, fixtures or logs. Test fixtures use made-up people.
- Migration `0137` is applied to production before merge (Kevin approves).
- Worker still refuses below Node 24 (existing rule).

## Review Focus

1. A candidate whose onboarding intake predates the new `profileFacts` field (no key in jsonb): facts script and form must treat it as empty, not crash. → Task 1 test `accepts an intake without profileFacts`, Task 3 test `missing profileFacts is empty`.
2. "Signed" clicked twice, or clicked while a card row already exists: exactly one row. → Task 2 test `signed twice makes one card row`.
3. A tracker-only paper result (`history.levels` string, no `marks`): curricula still found. → Task 3 test `reads levels from tracker history`.
4. Claude returns card text over a limit or with a subject not in the passed list: the check command refuses it. → Task 3 tests `rejects experience over 170 characters`, `rejects a subject that was not passed`.
5. Worker dies mid-run: the row does not stay `running` forever. → Task 4 test `running row older than one hour is claimed again`.

---

### Task 0: R1 probe — can a headless Claude run use the Canva connector? (manual, before any code)

**Files:** none committed. Notes go into the spec's Risks section.

- [ ] **Step 1:** On Kevin's Mac, in `~/.bgscheduler-hiring/contract-release/Scheduling`, run:

```bash
claude -p "Use the Canva search-designs tool to find designs titled 'Kru Kanoon'. Reply with the design id only." --permission-prompts none --allowedTools "mcp__*Canva*__search-designs" --output-format json
```

- [ ] **Step 2:** Pass = output contains the id of the Kanoon spike card. Record the exact tool name prefix the CLI uses (e.g. `mcp__claude_ai_Canva__`) in the spec as `CANVA_TOOL_PREFIX`.
- [ ] **Step 3:** If it fails, stop and tell Kevin. Tasks 5 changes to the fallback: a Claude desktop scheduled task (created with the scheduled-tasks tool) that runs the same prompt file every hour against `pending` rows. Tasks 1–4 and 6 are unchanged.

### Task 1: Extra facts field on the onboarding form

**Files:**
- Modify: `src/lib/hiring/onboarding.ts` (`onboardingIntake`)
- Modify: `src/components/hiring/onboarding-form.tsx`
- Test: `src/lib/hiring/__tests__/onboarding-intake.test.ts` (create)

**Interfaces:**
- Produces: `OnboardingIntake.profileFacts?: string` (trimmed, max 1000; empty string allowed and stored as absent).

- [ ] **Step 1: Write the failing tests**

```ts
it("accepts an intake without profileFacts", () => expect(onboardingIntake.parse(base).profileFacts).toBeUndefined());
it("keeps profileFacts up to 1000 characters", () => expect(onboardingIntake.parse({ ...base, profileFacts: " IELTS 8.0 " }).profileFacts).toBe("IELTS 8.0"));
it("rejects profileFacts over 1000 characters", () => expect(() => onboardingIntake.parse({ ...base, profileFacts: "x".repeat(1001) })).toThrow());
it("treats an empty profileFacts as absent", () => expect(onboardingIntake.parse({ ...base, profileFacts: "  " }).profileFacts).toBeUndefined());
```

`base` = a valid intake with made-up values (legalName "Test Person", distinct onsite/online emails).

- [ ] **Step 2:** `npx vitest run src/lib/hiring/__tests__/onboarding-intake.test.ts` → FAIL (`.strict()` rejects the key).
- [ ] **Step 3:** Add `profileFacts: z.string().trim().max(1000).optional().transform((v) => v || undefined)` to the object before `.strict()`. In the form, add a non-required `<textarea name="profileFacts" maxLength={1000}>` after "Earliest start date" with label "Test scores, awards or teaching experience for your BeGifted profile (optional)" and help text "BeGifted shows these on your tutor profile. Write only facts you can prove." Keep the `fields` array for inputs; render the textarea separately so `required` is not applied. The `changed` check in `submitOnboarding` already loops over intake keys; confirm it compares `undefined` correctly.
- [ ] **Step 4:** Test passes; `npx tsc --noEmit` clean.
- [ ] **Step 5:** Commit `feat(hiring): optional profile facts on the onboarding form`.

### Task 2: Card table, migration and the signed trigger

**Files:**
- Modify: `src/lib/db/schema.ts` (new `hiringProfileCards` after `hiringOnboarding`)
- Create: `drizzle/0137_hiring_profile_cards.sql` (via `npm run db:generate`, then trim per the drift memory: only this table)
- Modify: `src/lib/hiring/onboarding.ts` (`updateOnboarding`, action `signed`)
- Test: `src/lib/hiring/__tests__/profile-cards.integration.test.ts` (create)

**Interfaces:**
- Produces: `hiringProfileCards` table: `candidateId uuid pk → hiring_candidates (cascade)`, `status text<"pending"|"running"|"made"|"failed"> not null default 'pending'`, `attempts int not null default 0`, `canvaDesignId text`, `canvaEditUrl text`, `facts jsonb`, `error text`, `alertedAt timestamptz`, `claimedAt timestamptz`, `createdAt`, `updatedAt timestamptz not null default now()`.

- [ ] **Step 1: Write the failing tests**
  - `signed creates one pending card row` — after `updateOnboarding({action:"signed"})`, one row, `status "pending"`, `attempts 0`.
  - `signed twice makes one card row` — second call returns early; still one row.
  - `no row for invited or joined actions`.
- [ ] **Step 2:** `npm run test:integration -- profile-cards` → FAIL.
- [ ] **Step 3:** Add the table; in the `signed` branch, after `save({ signedAt: now })`, `tx.insert(hiringProfileCards).values({ candidateId: row.candidateId }).onConflictDoNothing()`.
- [ ] **Step 4:** Tests pass; generated SQL contains only `CREATE TABLE "hiring_profile_cards"` and its FK.
- [ ] **Step 5:** Commit `feat(hiring): queue a profile card when the contract is signed`.

### Task 3: Card rules (pure)

**Files:**
- Create: `src/lib/hiring/profile-card.ts`
- Test: `src/lib/hiring/__tests__/profile-card.test.ts`

**Interfaces:**
- Consumes: `Subject`, `PaperLevel`, `PaperMarks`, `PaperHistory`, `computeSheet` from `marking-sheet.ts`/`model.ts`; `HiringConfig.paperPassRules`.
- Produces:
  - `type CardInput = { preferredName: string; profileText: string; profileFacts: string; passedSubjects: Subject[]; waiverSubject: Subject | null; papers: { subject: Subject; marks: PaperMarks | null; history: PaperHistory | null }[] }`
  - `cardFacts(input: CardInput, rules: HiringConfig["paperPassRules"]): { ok: true; name: string; subjects: string[]; curricula: string[]; profileText: string; profileFacts: string } | { ok: false; error: "No passed paper on record" }`
  - `type CardText = { education: { degree: string; place: string }[]; experience: string | null; achievements: string[]; subjects: string[]; curricula: string[] }`
  - `checkCard(text: CardText, facts: Extract<ReturnType<typeof cardFacts>, { ok: true }>): { ok: true; starterPage: 1 | 2 | 3 | 4 } | { ok: false; errors: string[] }`

- [ ] **Step 1: Write the failing tests** (made-up people only)
  - `subjects come from passed subjects plus the waiver` — ticked [Maths, Physics], passed [Maths] → subjects `["Mathematics"]` style per `SUBJECTS` labels.
  - `adds Science before Biology, Chemistry or Physics` → `["Science","Chemistry","Biology"]`.
  - `curricula ladder up to highest passed` — passed only "AS / A-Level" → `["Key Stage","IGCSE","A-Level"]`; passed "IB SL / HL" → `["Key Stage","IGCSE","IB"]`; "Other" only → no card.
  - `reads levels from tracker history` — `history.levels: "IGCSE / GCSE"` and `marks: null` → `["Key Stage","IGCSE"]`.
  - `no passed paper gives the error` → `{ ok:false, error:"No passed paper on record" }`.
  - `missing profileFacts is empty`.
  - `name is Kru plus preferred name`.
  - `rejects experience over 170 characters`, `rejects an achievement over 40 characters`, `rejects more than 3 achievements`, `rejects more than 2 education lines`, `rejects a subject that was not passed`, `rejects curricula that differ from facts`.
  - `starter page` — experience+achievements → 1; achievements only → 2; experience only → 3; neither → 4.
- [ ] **Step 2:** `npx vitest run src/lib/hiring/__tests__/profile-card.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Levels for a paper: `marks` → `computeSheet(marks, rulesFor(subject)).levels.filter(passed)`; else split `history.levels` on `,`/`;` and keep exact `PAPER_LEVELS` matches. Ladder order `Key Stage → IGCSE → (A-Level | IB | AP, every top level passed)`.
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5:** Commit `feat(hiring): profile card rules`.

### Task 4: Card queue and the card script

**Files:**
- Create: `src/lib/hiring/profile-card-queue.ts`
- Create: `scripts/hiring-profile-card.ts` (subcommands below; `npm run hiring:card -- …` in `package.json`)
- Test: extend `src/lib/hiring/__tests__/profile-cards.integration.test.ts`

**Interfaces:**
- Produces:
  - `claimCard(db: Database, now?: Date): Promise<{ candidateId: string } | null>` — one transaction, `for update skip locked`; picks `pending`, or `failed` with `attempts < 3` and error ≠ "No passed paper on record", or `running` with `claimedAt < now − 1h`; sets `running`, `claimedAt`, `attempts + 1`.
  - `loadCardInput(db, candidateId): Promise<CardInput>`
  - `recordCardMade(db, candidateId, { designId, editUrl, facts: CardText })`
  - `recordCardFailed(db, candidateId, error: string): Promise<{ alert: boolean }>` — `alert` true once, when attempts reach 3 or error is "No passed paper on record", and sets `alertedAt`.
  - Script: `facts <id>` prints `cardFacts` JSON; `check <id> <cardTextJson>` prints `checkCard` JSON; `done <id> <designId> <editUrl> <cardTextJson>`; `failed <id> <reason>`. Exit 1 on bad args.
- [ ] **Step 1: Write the failing tests** — `claim takes pending then none`, `running row older than one hour is claimed again`, `failed after three attempts is not claimed`, `no passed paper is not retried`, `failed alerts once`, `made is final`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(hiring): profile card queue and script`.

### Task 5: Worker starts the Claude run

**Files:**
- Create: `scripts/hiring-profile-card.prompt.md`
- Create: `src/lib/hiring/profile-card-run.ts`
- Modify: `scripts/hiring-worker.ts` (after `requestDelivery`, inside the `--watch`/`--once` cycle)
- Modify: `src/lib/hiring/onboarding-config.ts` (env readers)
- Test: `src/lib/hiring/__tests__/profile-card-run.test.ts`

**Interfaces:**
- Consumes: `claimCard`, `recordCardFailed` (Task 4); `CANVA_TOOL_PREFIX` from Task 0.
- Produces: `cardRunArgs(env): string[]` and `runCardJob(db, deps): Promise<"none" | "made" | "failed">`.
- Env: `HIRING_CARD_ENABLED` ("true" to run), `HIRING_CARD_STARTER_DESIGN_ID`, `HIRING_CARD_FOLDER_ID`, `HIRING_CARD_ALERT_LINE_ID`.

- [ ] **Step 1: Write the failing tests**
  - `no args when disabled or env missing` → `runCardJob` returns "none" without spawning.
  - `args allow only the card tools` — contains `-p`, `--permission-prompts none`, `--no-session-persistence`, and an `--allowedTools` list of exactly: `${prefix}copy-design`, `${prefix}read-design`, `${prefix}edit-design`, `${prefix}move-item-to-folder`, `Bash(npm run hiring:card:*)`. Never `create-design`, never `--dangerously-skip-permissions`.
  - `no claim means no spawn`.
  - `a run that exits without done or failed marks the row failed` ("Card run ended without a result").
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Do not reuse `runClaude` (it forbids tools by design). Spawn `claude` directly with a 20-minute timeout, kill on worker stop (reuse `killChildren`). The prompt file holds the 7 steps from spec section 4, the text limits, the "never add a fact" rule, the starter design id and folder id (passed as arguments, not hard-coded), and the instruction to use `find_and_replace_text` per text run and read the design back before `commit`.
- [ ] **Step 4:** Tests pass; `npm run hiring:worker -- --once` locally with `HIRING_CARD_ENABLED` unset logs no card work.
- [ ] **Step 5:** Commit `feat(hiring): worker starts the profile card run`.

### Task 6: Status line and failure alert

**Files:**
- Modify: `src/lib/hiring/onboarding.ts` (`onboardingRoster` left-joins `hiringProfileCards`, selects `status`, `canvaEditUrl`, `error`)
- Modify: `src/components/hiring/onboarding-workspace.tsx` (one `<dd>` under "Contract signed")
- Modify: `src/lib/hiring/profile-card-run.ts` (send alert)
- Test: `src/components/hiring/__tests__/onboarding-workspace.test.tsx` (create or extend); extend `profile-card-run.test.ts`

- [ ] **Step 1: Write the failing tests**
  - Workspace shows "Profile card: waiting" (pending/running), "Profile card: made" with a link "Open in Canva" (`target="_blank" rel="noreferrer"`), "Profile card: failed — <error>".
  - `alert sends one LINE message` — when `recordCardFailed` returns `alert: true`, `pushLineTextMessage` is called once with `to: HIRING_CARD_ALERT_LINE_ID`, text `"⚠️ Profile card not made\n<candidate name>\n<error>"`, `retryKey` = `card:<candidateId>`.
- [ ] **Step 2–4:** Fail, implement, pass.
- [ ] **Step 5:** Commit `feat(hiring): profile card status and alert`.

### Task 7: Canva setup, docs and first live card (needs Kevin)

- [ ] **Step 1:** With Kevin's OK, build "Tutor Card Starters" in Canva: `copy-design` of deck pages Sunday (107), Mek (Biology), Art, Tito/Calvin into one design (4 pages), each photo replaced by the placeholder box (as done for the Kanoon spike card). Kevin approves the preview before `commit`.
- [ ] **Step 2:** Kevin creates folder "Tutor Profiles" and shares it with Natcha (marketing) (Can edit). Claude reads its id with `search-folders`.
- [ ] **Step 3:** Add a "Profile cards" section to `docs/features/hiring.md`: trigger, env vars, how to retry (set row to `pending`), the R1 fallback.
- [ ] **Step 4:** Release, each with Kevin's yes: apply `0137` → merge → update Mac worker checkout → set env on the Mac (`HIRING_CARD_*`) → next real signing; check the card in the folder and the "made" line.
- [ ] **Step 5:** Record result in `Codex_Workflows/TASKS.md` (task `CW-20261130-tutor-profile-cards`).

## Checks before calling it done

`npx tsc --noEmit`; `npm test`; `npm run test:integration -- profile-cards`; code-reviewer agent on the branch; verifier agent. Live check (Task 7 Step 4) is separate from local checks.
