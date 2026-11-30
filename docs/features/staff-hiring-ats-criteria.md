# Staff ATS screening criteria (first version)

Status: first version. Made on 30 November 2026 from the prescreen record of four office roles.
This page has no personal data. It gives counts and scores only.

## Where this is in the product

- The criteria are a typed constant in `src/lib/hiring/staff/criteria.ts`, keyed by SEEK job id, with one pure function `screenOutcome`.
- The Staff hiring tab (`/hiring/staff`) shows a closed, read-only "Screening criteria" part for each of the four roles. A role with a different SEEK job id shows no such part.
- Nothing in the product uses the criteria to score, rank, invite or reject a candidate. There is no stored score and no new database table.
- `screenOutcome` follows the measured rule exactly. It gave the same result as the analysis on each of the 243 rows of the record (84, 87, 70 and 2), with the Not Suitable hold and without it.

## What this is

BeGifted will build an applicant tracking system (ATS) for office roles.
The ATS must screen a new applicant in the same way as the human prescreen.
This page gives the criteria for each role and shows how well each criterion agrees with the human decision.

## How the numbers were made

- The human prescreen decision is the reference. It has three values: pass, look again, not pass.
- The inputs are the four desk scores (1 to 5), the count of rated dimensions, the expected salary, the budget check and the SEEK stage.
- A blank score means that there is not enough evidence. A blank score is not a zero.
- The desk average is the mean of the rated dimensions. It needs 3 or 4 rated dimensions.
- Each rule was scored with leave-one-out cross-validation. The threshold was fitted on all rows but one, and then applied to the row left out.
- AUC is the ranking quality. 1.00 is a perfect order. 0.50 is a random order.
- Precision: of the applicants that the rule passes, the share that the human also passed.
- Recall: of the applicants that the human passed, the share that the rule also passes.
- Each percentage has its count. Ranges are 95% confidence intervals (Wilson for shares, bootstrap for AUC).
- The review notes in the evidence text were not used as inputs. They state the decision, so they would leak the answer.

## The score scale

1 = limited relevant evidence with a clear gap. 2 = adjacent evidence. 3 = one direct example. 4 = clear ownership with specifics. 5 = strong repeated ownership, or impact that can be checked.

## Main findings

- **People Development** (84 rows, 7 passed): desk average AUC 0.85 (0.76 to 0.93). Final rule: precision 7/11 (0.64, 95% CI 0.35 to 0.85), recall 7/7 (1.00, 95% CI 0.65 to 1.00). Draft: too few passed rows.
- **Strategy & Ops** (87 rows, 40 passed): desk average AUC 0.99 (0.97 to 1.00). Final rule: precision 37/37 (1.00, 95% CI 0.91 to 1.00), recall 37/40 (0.93, 95% CI 0.80 to 0.97).
- **Marketing & Campaign** (70 rows, 30 passed): desk average AUC 0.92 (0.84 to 0.98). Final rule: precision 27/32 (0.84, 95% CI 0.68 to 0.93), recall 27/30 (0.90, 95% CI 0.74 to 0.96).
- **Talent Acquisition**: draft only. The role has 2 rows.

## People Development

SEEK job 95977289. Rows: 84. Passed: 7. Look again: 70. Not passed: 7.

### Dimensions and anchors

Each dimension has the same weight (0.25).

**L&D design**

- 1: No learning design work. The CV shows other work, such as sales, administration or recruiting.
- 2: Adjacent work only. The applicant arranged or coordinated training that other people designed.
- 3: One direct example. The applicant designed one course, onboarding programme or training plan.
- 4: Clear ownership. The applicant did the needs analysis and designed a full programme, with audience and size given.
- 5: Repeated ownership. The applicant designed many programmes or a full curriculum for a large group, with results given.

**OD & frameworks**

- 1: No organisation development work is shown.
- 2: Adjacent work only, such as general HR support, HR systems or performance paperwork.
- 3: One direct example, such as a skills matrix, a competency list or an individual development plan process.
- 4: Clear ownership of a framework that the organisation used, such as competencies, career paths or succession, with scope given.
- 5: Repeated ownership of organisation-wide frameworks, with adoption or results given.

**Hands-on delivery**

- 1: The applicant has not trained or facilitated groups.
- 2: Informal teaching only, such as showing procedures or products to new staff.
- 3: One direct example of training or facilitation that the applicant delivered.
- 4: Regular delivery by the applicant, such as workshops, on-the-job training or coaching, with group size or frequency given.
- 5: Delivery at scale, or train-the-trainer work, for many groups or sites, with reach given.

**Measurement**

- 1: No evaluation of learning is shown.
- 2: Records only, such as attendance or training hours.
- 3: One direct example of evaluation, such as a post-training test or survey.
- 4: A regular evaluation method that the applicant owns, such as tests before and after, or a named evaluation model.
- 5: Learning results linked to work performance, with a baseline and a number.

### Rule (draft)

- Pass: Desk average is 3.5 or higher, with 3 or 4 dimensions rated, and no knock-out applies.
- Look again: All other applicants. This includes each applicant with fewer than 3 rated dimensions, and each applicant on hold from a knock-out.
- Not pass: Draft only. The applicant states no experience in people development and in HR development, and no dimension has a score above 2.

Knock-outs:

- Fewer than 3 dimensions have a score: the result is not pass by score. It is look again, unless the not-pass rule of this role applies. Measured: 0 of 41 such rows passed the human prescreen.
- An earlier SEEK stage of Not Suitable: the result is look again until a person confirms the earlier reason. Measured: 0 of 60 such rows passed. With this hold, the rule passes 11 rows and 7 of them are human passes (without the hold: 5 of 23).

### Measured: pass against the rest

| Rule | AUC (95% CI) | Rule passes, human passed (precision) | Human passed, rule passes (recall) | Wrong passes | Missed passes |
|---|---|---|---|---|---|
| Baseline: desk average alone | 0.85 (0.76 to 0.93) | 5/23 (0.22, 95% CI 0.10 to 0.42) | 5/7 (0.71, 95% CI 0.36 to 0.92) | 18 | 2 |
| Weights fitted in each fold | 0.87 (0.79 to 0.94) | 5/21 (0.24, 95% CI 0.11 to 0.45) | 5/7 (0.71, 95% CI 0.36 to 0.92) | 16 | 2 |
| Final rule: desk average + Not Suitable hold | 0.96 (0.91 to 1.00) | 7/11 (0.64, 95% CI 0.35 to 0.85) | 7/7 (1.00, 95% CI 0.65 to 1.00) | 4 | 0 |

Final rule, leave-one-out confusion table: rule pass and human pass 7; rule pass and human not pass 4; rule not pass and human pass 0; rule not pass and human not pass 73.

### Measured: each criterion alone

| Criterion | Rows with a value | AUC alone, rated rows (95% CI) | AUC alone, all rows, blank = lowest | Without it: change in AUC of the average (95% CI) | Verdict |
|---|---|---|---|---|---|
| L&D design | 53 | 0.68 (0.54 to 0.82) | 0.81 | -0.02 to +0.02 | Keep. No clear gain or loss without it. |
| OD & frameworks | 43 | 0.69 (0.50 to 0.87) | 0.59 | -0.03 to +0.03 | Keep. No clear gain or loss without it. |
| Hands-on delivery | 56 | 0.79 (0.66 to 0.90) | 0.87 | -0.08 to +0.01 | Keep. No clear gain or loss without it. |
| Measurement | 38 | 0.68 (0.51 to 0.85) | 0.87 | -0.01 to +0.06 | Keep. No clear gain or loss without it. |
| Count of rated dimensions | 84 | 0.75 (0.62 to 0.86) | same | not in the average | Dropped as a score. Kept only as the minimum of 3. |
| Expected salary | 84 | 0.43 (0.22 to 0.65) | same | not in the average | Dropped. It does not order the applicants. |
| Budget check | 84 | 0.42 (0.16 to 0.65) | same | not in the average | Dropped. Above range passed 3/44; in range passed 4/31. |
| SEEK stage | 84 | 0.78 (0.68 to 0.86) | same | not in the average | Dropped as a score. Kept only as the Not Suitable hold (0/60 passed). |

A gate on salary above the budget was tested and not adopted: it removes 13 wrong passes and loses 3 human passes.

### Measured: three outcomes

The rule without the Not Suitable hold, applied to all rows (the threshold comes from the same rows).

| Human decision | Rule: pass | Rule: look again | Rule: not pass |
|---|---|---|---|
| Pass | 7 | 0 | 0 |
| Look again | 18 | 51 | 1 |
| Not pass | 0 | 3 | 4 |

Not pass against look again: the rule marks 5 rows as not pass and 4 are human not pass (precision 4/5 (0.80, 95% CI 0.38 to 0.96)). The rule finds 4 of 7 human not-pass rows (recall 4/7 (0.57, 95% CI 0.25 to 0.84)).
The desk average alone orders not pass below look again with AUC 0.76 (0.70 to 0.82) (a row with no desk average counts as lowest).
The not-pass rule was chosen on the same rows. Expect weaker numbers on new applicants.

## Strategy & Ops

SEEK job 95977323. Rows: 87. Passed: 40. Look again: 40. Not passed: 7.

### Dimensions and anchors

Each dimension has the same weight (0.25).

**Project ownership**

- 1: No project work is shown. The CV shows routine tasks only.
- 2: Support role only. The applicant helped on projects that other people led.
- 3: One direct example of a project that the applicant led, or a clear part of a project.
- 4: Clear ownership from the problem to the handover, with scope given, such as teams, budget or number of projects.
- 5: Repeated ownership of projects across teams, or a workstream built from zero, with results given.

**Process improvement**

- 1: No process change is shown.
- 2: Adjacent work only, such as reports, analysis or suggestions that other people put into use.
- 3: One direct example of a workflow, procedure or tool that the applicant changed.
- 4: Clear ownership of a redesign or an automation, with the old and new process described.
- 5: Repeated improvements that stayed in use, with time, cost or error numbers.

**Execution & rollout**

- 1: Nothing was put into use.
- 2: Plans or pilots only. Other people did the rollout.
- 3: One direct example of a change that went live.
- 4: Clear ownership of a rollout, with adoption shown, such as users, sites or teams.
- 5: Repeated rollouts across many sites or teams, with adoption that lasted.

**Measured outcomes**

- 1: No results are given.
- 2: Volume only, such as number of tasks or budget size. No before and after.
- 3: One direct result with a number.
- 4: Results with a baseline and a clear link to the applicant's own work.
- 5: Several results with baselines, or one result that can be checked.

### Rule

- Pass: Desk average is 3.67 or higher, with 3 or 4 dimensions rated, and no knock-out applies.
- Look again: All other applicants. This includes each applicant with fewer than 3 rated dimensions, and each applicant on hold from a knock-out.
- Not pass: 3 or 4 dimensions have a score, and the desk average is 2.33 or lower.

Knock-outs:

- Fewer than 3 dimensions have a score: the result is look again. It is not pass and it is not a rejection. Measured: 0 of 8 such rows passed the human prescreen.
- An earlier SEEK stage of Not Suitable: the result is look again until a person confirms the earlier reason. Measured: 0 of 9 such rows passed. With this hold, the rule passes 37 rows and 37 of them are human passes (without the hold: 37 of 37).

### Measured: pass against the rest

| Rule | AUC (95% CI) | Rule passes, human passed (precision) | Human passed, rule passes (recall) | Wrong passes | Missed passes |
|---|---|---|---|---|---|
| Baseline: desk average alone | 0.99 (0.97 to 1.00) | 37/37 (1.00, 95% CI 0.91 to 1.00) | 37/40 (0.93, 95% CI 0.80 to 0.97) | 0 | 3 |
| Weights fitted in each fold | 0.98 (0.96 to 1.00) | 36/37 (0.97, 95% CI 0.86 to 0.99) | 36/40 (0.90, 95% CI 0.77 to 0.96) | 1 | 4 |
| Final rule: desk average + Not Suitable hold | 0.99 (0.97 to 1.00) | 37/37 (1.00, 95% CI 0.91 to 1.00) | 37/40 (0.93, 95% CI 0.80 to 0.97) | 0 | 3 |

Final rule, leave-one-out confusion table: rule pass and human pass 37; rule pass and human not pass 0; rule not pass and human pass 3; rule not pass and human not pass 47.

### Measured: each criterion alone

| Criterion | Rows with a value | AUC alone, rated rows (95% CI) | AUC alone, all rows, blank = lowest | Without it: change in AUC of the average (95% CI) | Verdict |
|---|---|---|---|---|---|
| Project ownership | 79 | 0.89 (0.82 to 0.95) | 0.91 | -0.01 to +0.01 | Keep. No clear gain or loss without it. |
| Process improvement | 79 | 0.92 (0.86 to 0.97) | 0.94 | -0.05 to -0.01 | Keep. The rule is worse without it. |
| Execution & rollout | 79 | 0.90 (0.83 to 0.95) | 0.92 | -0.02 to +0.01 | Keep. No clear gain or loss without it. |
| Measured outcomes | 63 | 0.89 (0.83 to 0.94) | 0.84 | -0.02 to -0.00 | Keep. The rule is worse without it. |
| Count of rated dimensions | 87 | 0.65 (0.56 to 0.73) | same | not in the average | Dropped as a score. Kept only as the minimum of 3. |
| Expected salary | 87 | 0.66 (0.53 to 0.77) | same | not in the average | Dropped. It does not order the applicants. |
| Budget check | 87 | 0.48 (0.36 to 0.62) | same | not in the average | Dropped. Above range passed 4/11; in range passed 27/44. |
| SEEK stage | 87 | 0.30 (0.17 to 0.44) | same | not in the average | Dropped as a score. Kept only as the Not Suitable hold (0/9 passed). |

A gate on salary above the budget was tested and not adopted: it removes 0 wrong passes and loses 4 human passes.

### Measured: three outcomes

The rule without the Not Suitable hold, applied to all rows (the threshold comes from the same rows).

| Human decision | Rule: pass | Rule: look again | Rule: not pass |
|---|---|---|---|
| Pass | 37 | 3 | 0 |
| Look again | 0 | 38 | 2 |
| Not pass | 0 | 0 | 7 |

Not pass against look again: the rule marks 9 rows as not pass and 7 are human not pass (precision 7/9 (0.78, 95% CI 0.45 to 0.94)). The rule finds 7 of 7 human not-pass rows (recall 7/7 (1.00, 95% CI 0.65 to 1.00)).
The desk average alone orders not pass below look again with AUC 0.76 (0.63 to 0.88) (a row with no desk average counts as lowest).
The not-pass rule was chosen on the same rows. Expect weaker numbers on new applicants.

## Marketing & Campaign

SEEK job 95580121. Rows: 70. Passed: 30. Look again: 34. Not passed: 6.

### Dimensions and anchors

Each dimension has the same weight (0.25).

**Campaign execution**

- 1: No campaign work is shown. The CV shows other work, such as customer service or administration.
- 2: Support only. The applicant coordinated or assisted on campaigns that other people ran.
- 3: One direct example of a campaign or promotion that the applicant ran.
- 4: Clear ownership of campaigns from plan to result, with budget, channels or size given.
- 5: Repeated ownership of campaign plan and budget, with results given.

**Digital & analytics**

- 1: No digital channel work is shown.
- 2: Content or social posts only. No paid media and no data.
- 3: One direct example of paid media, a marketplace or CRM tool, or a performance report.
- 4: Clear ownership of paid channels and reports, with tools and numbers named.
- 5: Tracking from spend to leads or sales, with an improvement shown.

**Coordination & events**

- 1: No event or partner coordination is shown.
- 2: Logistics support only at events.
- 3: One direct example of an event, or of vendor or partner coordination, that the applicant ran.
- 4: Clear ownership of events from concept to follow-up, with budget, venue or team given.
- 5: Repeated ownership of large events or many partners, with results after the event.

**Ownership & problem-solving**

- 1: Task support only. No independent work is shown.
- 2: Junior or intern work under close direction.
- 3: One direct example of a decision or a problem that the applicant handled alone.
- 4: Clear independent ownership of budget or decisions, with specifics.
- 5: Repeated independent ownership, with problems solved and results given.

### Rule

- Pass: Desk average is 3.5 or higher, with 3 or 4 dimensions rated, and no knock-out applies.
- Look again: All other applicants. This includes each applicant with fewer than 3 rated dimensions, and each applicant on hold from a knock-out.
- Not pass: 1 or more dimensions have a score, and no dimension has a score above 2.

Knock-outs:

- Fewer than 3 dimensions have a score: the result is not pass by score. It is look again, unless the not-pass rule of this role applies. Measured: 0 of 5 such rows passed the human prescreen.
- An earlier SEEK stage of Not Suitable: the result is look again until a person confirms the earlier reason. Measured: 0 of 7 such rows passed. With this hold, the rule passes 32 rows and 27 of them are human passes (without the hold: 27 of 32).

### Measured: pass against the rest

| Rule | AUC (95% CI) | Rule passes, human passed (precision) | Human passed, rule passes (recall) | Wrong passes | Missed passes |
|---|---|---|---|---|---|
| Baseline: desk average alone | 0.92 (0.84 to 0.98) | 27/32 (0.84, 95% CI 0.68 to 0.93) | 27/30 (0.90, 95% CI 0.74 to 0.96) | 5 | 3 |
| Weights fitted in each fold | 0.95 (0.88 to 0.99) | 27/30 (0.90, 95% CI 0.74 to 0.96) | 27/30 (0.90, 95% CI 0.74 to 0.96) | 3 | 3 |
| Final rule: desk average + Not Suitable hold | 0.95 (0.89 to 0.99) | 27/32 (0.84, 95% CI 0.68 to 0.93) | 27/30 (0.90, 95% CI 0.74 to 0.96) | 5 | 3 |

Final rule, leave-one-out confusion table: rule pass and human pass 27; rule pass and human not pass 5; rule not pass and human pass 3; rule not pass and human not pass 35.

### Measured: each criterion alone

| Criterion | Rows with a value | AUC alone, rated rows (95% CI) | AUC alone, all rows, blank = lowest | Without it: change in AUC of the average (95% CI) | Verdict |
|---|---|---|---|---|---|
| Campaign execution | 69 | 0.93 (0.86 to 0.98) | 0.93 | -0.06 to -0.00 | Keep. The rule is worse without it. |
| Digital & analytics | 53 | 0.68 (0.53 to 0.81) | 0.76 | -0.01 to +0.03 | Keep. No clear gain or loss without it. |
| Coordination & events | 60 | 0.77 (0.66 to 0.88) | 0.77 | -0.04 to +0.05 | Keep. No clear gain or loss without it. |
| Ownership & problem-solving | 66 | 0.81 (0.71 to 0.90) | 0.83 | +0.00 to +0.02 | Keep. No clear gain or loss without it. |
| Count of rated dimensions | 70 | 0.68 (0.58 to 0.78) | same | not in the average | Dropped as a score. Kept only as the minimum of 3. |
| Expected salary | 69 | 0.60 (0.46 to 0.74) | same | not in the average | Dropped. It does not order the applicants. |
| Budget check | 70 | 0.23 (0.11 to 0.35) | same | not in the average | Dropped. Above range passed 3/6; in range passed 22/48. |
| SEEK stage | 70 | 0.20 (0.08 to 0.33) | same | not in the average | Dropped as a score. Kept only as the Not Suitable hold (0/7 passed). |

A gate on salary above the budget was tested and not adopted: it removes 2 wrong passes and loses 3 human passes.

### Measured: three outcomes

The rule without the Not Suitable hold, applied to all rows (the threshold comes from the same rows).

| Human decision | Rule: pass | Rule: look again | Rule: not pass |
|---|---|---|---|
| Pass | 28 | 2 | 0 |
| Look again | 5 | 26 | 3 |
| Not pass | 0 | 1 | 5 |

Not pass against look again: the rule marks 8 rows as not pass and 5 are human not pass (precision 5/8 (0.62, 95% CI 0.31 to 0.86)). The rule finds 5 of 6 human not-pass rows (recall 5/6 (0.83, 95% CI 0.44 to 0.97)).
The desk average alone orders not pass below look again with AUC 0.90 (0.78 to 0.98) (a row with no desk average counts as lowest).
The not-pass rule was chosen on the same rows. Expect weaker numbers on new applicants.

## Talent Acquisition

SEEK job 96088431. Rows: 2. Passed: 1. Look again: 1. Not passed: 0.

### Dimensions and anchors

Each dimension has the same weight (0.25).

**Sourcing & pipeline**

- 1: No sourcing work is shown.
- 2: Posting job ads and receiving applications only.
- 3: One direct example of active sourcing, such as direct search or a named channel.
- 4: Clear ownership of a pipeline for several roles, with channels and volumes given.
- 5: Repeated ownership of pipelines, with numbers such as roles filled or time to fill.

**Screening & assessment**

- 1: No screening work is shown.
- 2: Scheduling interviews only.
- 3: One direct example of CV screening or first interviews done by the applicant.
- 4: Clear ownership of screening with a stated method, such as criteria or structured interviews.
- 5: Repeated ownership of assessment design, with quality-of-hire or pass-rate evidence.

**Stakeholders & closing**

- 1: No work with hiring managers or offers is shown.
- 2: Passing messages between candidates and managers only.
- 3: One direct example of work with a hiring manager, or of an offer handled to acceptance.
- 4: Clear ownership of offers and manager relations, with roles closed.
- 5: Repeated closing of difficult roles, with acceptance numbers.

**Recruitment process & data**

- 1: No process or data work is shown.
- 2: Record keeping only.
- 3: One direct example of a tracker, a report or a process step that the applicant improved.
- 4: Clear ownership of the recruitment process and its reports, with tools named.
- 5: Process changes that data shows, such as a shorter time to hire.

### Rule (draft)

- Pass: Desk average is 3.5 or higher, with 3 or 4 dimensions rated, and no knock-out applies.
- Look again: All other applicants. This includes each applicant with fewer than 3 rated dimensions, and each applicant on hold from a knock-out.
- Not pass: Draft only. 3 or 4 dimensions have a score, and the desk average is 2.33 or lower. This rule is taken from Strategy & Ops.

### Measured

This role has 2 rows. One passed and one is look again. The draft rule gives the same two results.
Two rows are too few to measure a rule. The dimensions come from the role's scoring list. The thresholds come from the other roles.
Measure this role again when it has 30 or more decided rows.

## What was dropped and why

- **Fitted weights.** Weights fitted in cross-validation did not beat equal weights in any role. The gain was inside the noise each time. Equal weights are kept because they are simple and they match the desk average that staff already read.
- **Expected salary and budget check.** They do not order the applicants. Applicants above the budget passed in each role. A gate on "above budget" loses human passes in each role.
- **SEEK stage as a score.** It is an earlier human decision, and a new applicant does not have one. It is kept only as a hold for applicants who return with an earlier Not Suitable stage (0 of 76 such rows passed in the three measured roles).
- **Count of rated dimensions as a score.** It is kept only as a minimum: fewer than 3 rated dimensions gives look again (0 of 54 such rows passed).
- **Years of experience that the applicant states on SEEK.** AUC 0.69 (0.48 to 0.82) for People Development and 0.60 (0.47 to 0.72) for Strategy & Ops. Marketing has no such field. It is not in the pass rule.
- **Time in the current job.** AUC 0.45, 0.50 and 0.64 for the three roles. Dropped.
- **Words in the CV summary** (for example "built", "deployed", "budget"). Tested on the applicants near the pass line. No usable signal. Dropped.
- **No dimension was dropped.** No dimension makes the rule clearly better when it is removed. The weakest dimensions alone are OD & frameworks (People Development) and Digital & analytics (Marketing). They stay at equal weight until more rows show a clear effect.

## Extra criteria that the misses point to (proposed, not adopted)

These come from the rows where the rule and the human differ. Kem must confirm them before the ATS uses them.

- **People Development: hold when the expected salary is more than 1.5 times the budget top.** 9 rows, 0 passed. It removes 1 more wrong pass after the Not Suitable hold (4 to 3) and loses 0 human passes. Applicants at 1.33 times the top did pass, so a lower line is wrong.
- **People Development: one applicant, one decision.** 1 wrong pass is a second application from the same person. The ATS must join duplicate applications.
- **Marketing: pass needs Campaign execution of 4 or more.** In cross-validation the wrong passes go from 5 to 2 and the found human passes go from 27 to 26 of 30. The 3 removed rows have event or operations profiles with Campaign execution of 3.
- **Marketing: hold when the expected salary is more than 1.2 times the budget top.** 1 row only, and it was a human hold. Too few rows to measure.
- **Strategy & Ops: no extra criterion.** The rule makes 0 wrong passes. It misses 3 human passes with a desk average from 3.0 to 3.5. Each of these CVs names one change that the applicant built and put into use. This idea could not be measured from the inputs.

## Limits of the data

- **One snapshot, one reviewer team.** All rows come from one prescreen round. The numbers show agreement with that round, not hiring success. No interview result is recorded yet.
- **The scores and the decision are not independent.** The reviewer could see the desk scores. Part of the high agreement in Strategy & Ops can come from that.
- **People Development has 7 passed rows.** The recall range is 0.36 to 0.92 for the baseline. The threshold and the not-pass rule are a draft. Also, 60 of its 84 rows had an earlier Not Suitable stage, and none of them passed, even with a desk average of 5.0. For this role the human decision follows the earlier stage more than the scores. In the 24 rows without that stage, the desk average has AUC 0.82 (0.61 to 0.98).
- **Talent Acquisition has 2 rows.** Its criteria are a draft from the dimension list.
- **Not pass is rare.** 7, 7 and 6 rows in the three roles. The not-pass rules were chosen on the same rows. They are not cross-validated, except the 2.33 line in Strategy & Ops (cross-validated precision 7/9, recall 7/7).
- **"Look again" has two meanings in the record.** It holds applicants that the reviewer judged as reserve, and applicants that nobody has read yet (no scores). The rule sends both to look again.
- **The rule needs desk scores.** A new applicant must get the four scores first, by a person or by a model that uses the anchors on this page. If the scores are made in a different way, the measured numbers do not carry over.
- **The Marketing budget range is an assumption** (35,000 to 50,000 baht a month, from the in-range rows).
- **Many rules were tried.** More than 40 rule shapes per role were scored. The chosen rule is the plain one, not the best-scoring one, to keep this from flattering the numbers.
- **The not-pass rule can apply with fewer than 3 scores.** For People Development and Marketing & Campaign, the measured not-pass rule does not need 3 rated dimensions. Thus an applicant with 1 or 2 low scores (or, for People Development, no score and no stated experience) gets not pass and not look again. In the record this was 5 rows for People Development and 3 rows for Marketing & Campaign. The product text for these two roles says this. For Strategy & Ops and Talent Acquisition, fewer than 3 scores always gives look again.
- **The Not Suitable hold only stops a pass.** An applicant under the pass line gets the same result with the hold and without it. Talent Acquisition has no hold in this version, because the role has no such rows.
- **The numbers on the tab are the cross-validated numbers.** With the final pass line applied to all rows, Marketing & Campaign has 28 human passes in 32 rule passes (27 in cross-validation). The other roles are the same in the two methods.

## What Kem must confirm

1. Is an earlier Not Suitable stage a firm block on pass? The record says yes (0 of 76).
2. Is the pass line right: desk average 3.5 for People Development and Marketing, 3.67 for Strategy & Ops?
3. Is "look again" a judgement, or is it also the default for applicants that nobody has read?
4. At what salary is an applicant put on hold? The record passes applicants at 1.33 times the budget top and holds applicants at 1.4 times and above.
5. Marketing: must Campaign execution be 4 or more for a pass?
6. Strategy & Ops: does one named change that the applicant built and put into use move a 3.0 to 3.6 applicant to pass?
7. Are the not-pass rules right? For People Development the scores do not separate not pass from look again.
8. Are the anchors for each score right, most of all for Talent Acquisition?
9. What is the Marketing budget range?
10. Who gives the four scores for a new applicant?
11. People Development and Marketing: is not pass correct for an applicant with fewer than 3 scores, or must such an applicant always get look again?
12. Talent Acquisition: must an earlier Not Suitable stage hold a pass, as in the other roles?

## Files

- `src/lib/hiring/staff/criteria.ts`: the same criteria in a form that the product can read.
- The measurement scripts and the private notes stay outside the repository, with the applicant data.
