// Staff (office role) screening criteria, first version. Read-only reference: nothing in the app scores, ranks or
// invites a candidate from this file. The numbers come from one human prescreen round (counts only, no personal data);
// see docs/features/staff-hiring-ats-criteria.md.

export const STAFF_CRITERIA_VERSION = 1;
export const STAFF_CRITERIA_MADE_ON = "2026-11-30";

export type StaffScreenOutcome = "pass" | "look_again" | "not_pass";

/** How a role decides "not pass". Each role has its own rule; none of them is cross-validated on new applicants. */
export type StaffNotPassRule =
  | { kind: "average_at_most"; line: number } // 3 or 4 scores, and the average is at or below the line
  | { kind: "no_score_above"; max: number } // 1 or more scores, and none above max
  | { kind: "no_experience_and_no_score_above"; max: number }; // the applicant states no experience, and no score above max

export interface StaffCriteria {
  key: string;
  role: string;
  seekJobId: string;
  /** "draft": too few decided rows to measure the rule. */
  status: "measured" | "draft";
  /** Four dimensions, each scored 1 to 5. `anchors[0]` describes a score of 1, `anchors[4]` a score of 5. */
  dimensions: { key: string; label: string; weight: number; anchors: string[] }[];
  passLine: number;
  /** An earlier SEEK stage of "Not Suitable" holds a pass at look again. */
  notSuitableHold: boolean;
  notPass: StaffNotPassRule;
  text: { pass: string; lookAgain: string; notPass: string };
  knockouts: { rule: string; measured: string }[];
  /** Agreement with the human prescreen, leave-one-out. Null where the role has too few rows. */
  measured: { rows: number; humanPasses: number; rulePasses: number | null; rightPasses: number | null; auc: number | null; method: string };
}

/** Keyed by SEEK job id. */
export const STAFF_CRITERIA: Record<string, StaffCriteria> = {
  "95977289": {
    key: "people-development", role: "People Development", seekJobId: "95977289", status: "draft",
    dimensions: [
      { key: "ld-design", label: "L&D design", weight: 0.25, anchors: [
        "No learning design work. The CV shows other work, such as sales, administration or recruiting.",
        "Adjacent work only. The applicant arranged or coordinated training that other people designed.",
        "One direct example. The applicant designed one course, onboarding programme or training plan.",
        "Clear ownership. The applicant did the needs analysis and designed a full programme, with audience and size given.",
        "Repeated ownership. The applicant designed many programmes or a full curriculum for a large group, with results given.",
      ] },
      { key: "od-frameworks", label: "OD & frameworks", weight: 0.25, anchors: [
        "No organisation development work is shown.",
        "Adjacent work only, such as general HR support, HR systems or performance paperwork.",
        "One direct example, such as a skills matrix, a competency list or an individual development plan process.",
        "Clear ownership of a framework that the organisation used, such as competencies, career paths or succession, with scope given.",
        "Repeated ownership of organisation-wide frameworks, with adoption or results given.",
      ] },
      { key: "hands-on-delivery", label: "Hands-on delivery", weight: 0.25, anchors: [
        "The applicant has not trained or facilitated groups.",
        "Informal teaching only, such as showing procedures or products to new staff.",
        "One direct example of training or facilitation that the applicant delivered.",
        "Regular delivery by the applicant, such as workshops, on-the-job training or coaching, with group size or frequency given.",
        "Delivery at scale, or train-the-trainer work, for many groups or sites, with reach given.",
      ] },
      { key: "measurement", label: "Measurement", weight: 0.25, anchors: [
        "No evaluation of learning is shown.",
        "Records only, such as attendance or training hours.",
        "One direct example of evaluation, such as a post-training test or survey.",
        "A regular evaluation method that the applicant owns, such as tests before and after, or a named evaluation model.",
        "Learning results linked to work performance, with a baseline and a number.",
      ] },
    ],
    passLine: 3.5, notSuitableHold: true, notPass: { kind: "no_experience_and_no_score_above", max: 2 },
    text: { pass: "Desk average is 3.5 or higher, with 3 or 4 dimensions rated, and no knock-out applies.", lookAgain: "All other applicants. This includes each applicant with fewer than 3 rated dimensions, and each applicant on hold from a knock-out.", notPass: "Draft only. The applicant states no experience in people development and in HR development, and no dimension has a score above 2." },
    knockouts: [
      { rule: "Fewer than 3 dimensions have a score: the result is not pass by score. It is look again, unless the not-pass rule of this role applies.", measured: "0 of 41 such rows passed the human prescreen." },
      { rule: "An earlier SEEK stage of Not Suitable: the result is look again until a person confirms the earlier reason.", measured: "0 of 60 such rows passed. With this hold, the rule passes 11 rows and 7 of them are human passes (without the hold: 5 of 23)." },
    ],
    measured: { rows: 84, humanPasses: 7, rulePasses: 11, rightPasses: 7, auc: 0.959, method: "leave-one-out cross-validation; pass against the rest; threshold fitted in each fold; 95% CI: Wilson, bootstrap for AUC" },
  },
  "95977323": {
    key: "strategy-ops", role: "Strategy & Ops", seekJobId: "95977323", status: "measured",
    dimensions: [
      { key: "project-ownership", label: "Project ownership", weight: 0.25, anchors: [
        "No project work is shown. The CV shows routine tasks only.",
        "Support role only. The applicant helped on projects that other people led.",
        "One direct example of a project that the applicant led, or a clear part of a project.",
        "Clear ownership from the problem to the handover, with scope given, such as teams, budget or number of projects.",
        "Repeated ownership of projects across teams, or a workstream built from zero, with results given.",
      ] },
      { key: "process-improvement", label: "Process improvement", weight: 0.25, anchors: [
        "No process change is shown.",
        "Adjacent work only, such as reports, analysis or suggestions that other people put into use.",
        "One direct example of a workflow, procedure or tool that the applicant changed.",
        "Clear ownership of a redesign or an automation, with the old and new process described.",
        "Repeated improvements that stayed in use, with time, cost or error numbers.",
      ] },
      { key: "execution-rollout", label: "Execution & rollout", weight: 0.25, anchors: [
        "Nothing was put into use.",
        "Plans or pilots only. Other people did the rollout.",
        "One direct example of a change that went live.",
        "Clear ownership of a rollout, with adoption shown, such as users, sites or teams.",
        "Repeated rollouts across many sites or teams, with adoption that lasted.",
      ] },
      { key: "measured-outcomes", label: "Measured outcomes", weight: 0.25, anchors: [
        "No results are given.",
        "Volume only, such as number of tasks or budget size. No before and after.",
        "One direct result with a number.",
        "Results with a baseline and a clear link to the applicant's own work.",
        "Several results with baselines, or one result that can be checked.",
      ] },
    ],
    passLine: 11 / 3, notSuitableHold: true, notPass: { kind: "average_at_most", line: 7 / 3 },
    text: { pass: "Desk average is 3.67 or higher, with 3 or 4 dimensions rated, and no knock-out applies.", lookAgain: "All other applicants. This includes each applicant with fewer than 3 rated dimensions, and each applicant on hold from a knock-out.", notPass: "3 or 4 dimensions have a score, and the desk average is 2.33 or lower." },
    knockouts: [
      { rule: "Fewer than 3 dimensions have a score: the result is look again. It is not pass and it is not a rejection.", measured: "0 of 8 such rows passed the human prescreen." },
      { rule: "An earlier SEEK stage of Not Suitable: the result is look again until a person confirms the earlier reason.", measured: "0 of 9 such rows passed. With this hold, the rule passes 37 rows and 37 of them are human passes (without the hold: 37 of 37)." },
    ],
    measured: { rows: 87, humanPasses: 40, rulePasses: 37, rightPasses: 37, auc: 0.989, method: "leave-one-out cross-validation; pass against the rest; threshold fitted in each fold; 95% CI: Wilson, bootstrap for AUC" },
  },
  "95580121": {
    key: "marketing-campaign", role: "Marketing & Campaign", seekJobId: "95580121", status: "measured",
    dimensions: [
      { key: "campaign-execution", label: "Campaign execution", weight: 0.25, anchors: [
        "No campaign work is shown. The CV shows other work, such as customer service or administration.",
        "Support only. The applicant coordinated or assisted on campaigns that other people ran.",
        "One direct example of a campaign or promotion that the applicant ran.",
        "Clear ownership of campaigns from plan to result, with budget, channels or size given.",
        "Repeated ownership of campaign plan and budget, with results given.",
      ] },
      { key: "digital-analytics", label: "Digital & analytics", weight: 0.25, anchors: [
        "No digital channel work is shown.",
        "Content or social posts only. No paid media and no data.",
        "One direct example of paid media, a marketplace or CRM tool, or a performance report.",
        "Clear ownership of paid channels and reports, with tools and numbers named.",
        "Tracking from spend to leads or sales, with an improvement shown.",
      ] },
      { key: "coordination-events", label: "Coordination & events", weight: 0.25, anchors: [
        "No event or partner coordination is shown.",
        "Logistics support only at events.",
        "One direct example of an event, or of vendor or partner coordination, that the applicant ran.",
        "Clear ownership of events from concept to follow-up, with budget, venue or team given.",
        "Repeated ownership of large events or many partners, with results after the event.",
      ] },
      { key: "ownership-problem-solving", label: "Ownership & problem-solving", weight: 0.25, anchors: [
        "Task support only. No independent work is shown.",
        "Junior or intern work under close direction.",
        "One direct example of a decision or a problem that the applicant handled alone.",
        "Clear independent ownership of budget or decisions, with specifics.",
        "Repeated independent ownership, with problems solved and results given.",
      ] },
    ],
    passLine: 3.5, notSuitableHold: true, notPass: { kind: "no_score_above", max: 2 },
    text: { pass: "Desk average is 3.5 or higher, with 3 or 4 dimensions rated, and no knock-out applies.", lookAgain: "All other applicants. This includes each applicant with fewer than 3 rated dimensions, and each applicant on hold from a knock-out.", notPass: "1 or more dimensions have a score, and no dimension has a score above 2." },
    knockouts: [
      { rule: "Fewer than 3 dimensions have a score: the result is not pass by score. It is look again, unless the not-pass rule of this role applies.", measured: "0 of 5 such rows passed the human prescreen." },
      { rule: "An earlier SEEK stage of Not Suitable: the result is look again until a person confirms the earlier reason.", measured: "0 of 7 such rows passed. With this hold, the rule passes 32 rows and 27 of them are human passes (without the hold: 27 of 32)." },
    ],
    measured: { rows: 70, humanPasses: 30, rulePasses: 32, rightPasses: 27, auc: 0.95, method: "leave-one-out cross-validation; pass against the rest; threshold fitted in each fold; 95% CI: Wilson, bootstrap for AUC" },
  },
  "96088431": {
    key: "talent-acquisition", role: "Talent Acquisition", seekJobId: "96088431", status: "draft",
    dimensions: [
      { key: "sourcing-pipeline", label: "Sourcing & pipeline", weight: 0.25, anchors: [
        "No sourcing work is shown.",
        "Posting job ads and receiving applications only.",
        "One direct example of active sourcing, such as direct search or a named channel.",
        "Clear ownership of a pipeline for several roles, with channels and volumes given.",
        "Repeated ownership of pipelines, with numbers such as roles filled or time to fill.",
      ] },
      { key: "screening-assessment", label: "Screening & assessment", weight: 0.25, anchors: [
        "No screening work is shown.",
        "Scheduling interviews only.",
        "One direct example of CV screening or first interviews done by the applicant.",
        "Clear ownership of screening with a stated method, such as criteria or structured interviews.",
        "Repeated ownership of assessment design, with quality-of-hire or pass-rate evidence.",
      ] },
      { key: "stakeholders-closing", label: "Stakeholders & closing", weight: 0.25, anchors: [
        "No work with hiring managers or offers is shown.",
        "Passing messages between candidates and managers only.",
        "One direct example of work with a hiring manager, or of an offer handled to acceptance.",
        "Clear ownership of offers and manager relations, with roles closed.",
        "Repeated closing of difficult roles, with acceptance numbers.",
      ] },
      { key: "recruitment-process-data", label: "Recruitment process & data", weight: 0.25, anchors: [
        "No process or data work is shown.",
        "Record keeping only.",
        "One direct example of a tracker, a report or a process step that the applicant improved.",
        "Clear ownership of the recruitment process and its reports, with tools named.",
        "Process changes that data shows, such as a shorter time to hire.",
      ] },
    ],
    passLine: 3.5, notSuitableHold: false, notPass: { kind: "average_at_most", line: 7 / 3 },
    text: { pass: "Desk average is 3.5 or higher, with 3 or 4 dimensions rated, and no knock-out applies.", lookAgain: "All other applicants. This includes each applicant with fewer than 3 rated dimensions, and each applicant on hold from a knock-out.", notPass: "Draft only. 3 or 4 dimensions have a score, and the desk average is 2.33 or lower. This rule is taken from Strategy & Ops." },
    knockouts: [
      { rule: "Fewer than 3 dimensions have a score: the result is look again.", measured: "Not measured for this role. Taken from the other roles." },
    ],
    measured: { rows: 2, humanPasses: 1, rulePasses: null, rightPasses: null, auc: null, method: "none: 2 rows" },
  },
};

export const staffCriteria = (seekJobId: string): StaffCriteria | null => STAFF_CRITERIA[seekJobId] ?? null;

const MIN_SCORED = 3;
const EPSILON = 1e-9; // the same tolerance as the analysis, so 3.5 and 11/3 compare the same way there and here
const two = (n: number) => n.toFixed(2);

/**
 * The screening outcome of one applicant from the four desk scores.
 * 1. A blank score (null, or not a number from 1 to 5) is "not enough evidence". It is left out; it is never a zero.
 * 2. The average is the weighted mean of the scored dimensions. It needs 3 or 4 scores, else it is null.
 * 3. Average at or above the pass line: pass, unless the Not Suitable hold applies (then look again).
 * 4. Else the role's not-pass rule decides between not pass and look again.
 */
export function screenOutcome(
  criteria: StaffCriteria,
  input: { scores: readonly (number | null | undefined)[]; seekStage?: string | null; statesNoExperience?: boolean },
): { outcome: StaffScreenOutcome; average: number | null; scored: number; reason: string } {
  let scored = 0;
  let total = 0;
  let weight = 0;
  let top = 0;
  criteria.dimensions.forEach((dimension, i) => {
    const score = input.scores[i];
    if (typeof score !== "number" || !(score >= 1 && score <= 5)) return;
    scored += 1;
    total += dimension.weight * score;
    weight += dimension.weight;
    top = Math.max(top, score);
  });
  const average = scored >= MIN_SCORED ? total / weight : null;
  const done = (outcome: StaffScreenOutcome, reason: string) => ({ outcome, average, scored, reason });

  if (average !== null && average >= criteria.passLine - EPSILON) {
    return criteria.notSuitableHold && input.seekStage === "Not Suitable"
      ? done("look_again", "The average passes, but an earlier SEEK stage is Not Suitable. A person must confirm.")
      : done("pass", `Average ${two(average)} is at or above the pass line ${two(criteria.passLine)}.`);
  }
  const rule = criteria.notPass;
  const notPass = rule.kind === "average_at_most" ? average !== null && average <= rule.line + EPSILON
    : rule.kind === "no_score_above" ? scored >= 1 && top <= rule.max
      : input.statesNoExperience === true && top <= rule.max;
  if (notPass) {
    return done("not_pass", rule.kind === "average_at_most" ? `Average ${two(average!)} is at or below ${two(rule.line)}.`
      : rule.kind === "no_score_above" ? `No score is above ${rule.max}.`
        : `The applicant states no experience, and no score is above ${rule.max}.`);
  }
  return done("look_again", average === null ? `Only ${scored} of ${criteria.dimensions.length} dimensions have a score.`
    : `Average ${two(average)} is below the pass line ${two(criteria.passLine)}.`);
}
