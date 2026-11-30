// A synthetic hiring data set at production scale (29 Nov 2026: 979 candidates, 269 active, 247 in the funnel,
// 17 final papers in 8 paper groups, 15 ATS backtest pairs). Seeded and dated from a fixed clock, so two runs give the
// same rows. Made-up people only ("Sample …"): this repo is public. One set of rows feeds both the real server reports
// (through `fakeDb`) and the /api/hiring payload, so every surface reads the same facts.

export const METRICS_NOW = "2026-11-29T05:00:00.000Z";
const DAY = 86_400_000;

const FIRST = ["Anan", "Bea", "Chai", "Dara", "Ellie", "Fah", "Gus", "Hana", "Ivan", "Jin", "Kanya", "Leo", "Mali", "Nok", "Omar", "Ploy",
  "Quinn", "Rin", "Sam", "Tara", "Umi", "Vee", "Win", "Yui", "Zak", "Aree", "Bow", "Cee", "Dew", "Earn", "Fern", "Gam", "Ice", "Jan",
  "Kim", "Lin", "Mew", "Nam", "Oil", "Pang"];
const LAST = ["Testa", "Mockley", "Demo", "Fixture", "Placeholder", "Specimen", "Example", "Dummy", "Trial", "Pilot", "Draft", "Proto",
  "Model", "Stand", "Proxy", "Ditto", "Copy", "Facsimile", "Replica", "Mimic", "Token", "Stub", "Shadow", "Echo", "Mirror"];
// Production names and emails run long (a third have a middle name or a joined surname), so cut text shows as it would.
const MIDDLE = ["Arunrat", "Benjamas", "Chanthira", "Duangporn", "Ekkachai", "Fahsai", "Kittiphong", "Natthawut"];
const JOINED = ["Samplewong", "Mockarat", "Demosakul", "Fixturanon", "Placeholdpong", "Specimenchai", "Examplarat"];
// Words for the long résumé-like texts (assessment reasons, summaries, pre-screen answers): made up, seeded, no real data.
const VOCAB = ("taught tutored students IGCSE A-Level IB mathematics physics chemistry lesson planning assessment feedback curriculum syllabus "
  + "exam preparation coursework marking scheme university degree bachelor master honours teaching assistant classroom online one-to-one "
  + "small group progress report parents weekly homework revision past papers grade improvement mentor department international "
  + "bilingual english proficiency IELTS certificate volunteer workshop laboratory practical worked examples differentiated support "
  + "learners confidence problem solving evidence resume states clearly years experience subject level").split(" ");
// [subject, weight]. English is three teaching tracks that share one paper group.
const SUBJECTS = [["Mathematics", 20], ["English Language", 9], ["EFL/ESL", 10], ["Physics", 8], ["Chemistry", 8], ["Biology", 7],
  ["Economics", 6], ["Computer Science", 5], ["Business Studies", 5], ["English Literature", 5], ["Psychology", 4], ["History", 4],
  ["Thai", 3], ["ICT", 3], ["Geography", 2], ["French", 1]];
// Exact counts, so the totals match production. Active (269) first, then the rest (710).
const STAGE_COUNTS = [["new", 115], ["review", 38], ["pre_screen", 46], ["onsite_invited", 14], ["onsite_booked", 24], ["paper_passed", 4],
  ["mock_invited", 3], ["mock_booked", 25], ["soft_rejected", 290], ["stopped", 255], ["no_reply", 70], ["no_booking", 35],
  ["rejected", 45], ["hired", 15]];
const ACTIVE = new Set(["new", "review", "pre_screen", "onsite_invited", "onsite_booked", "paper_passed", "mock_invited", "mock_booked"]);
const RIGHTS = [["I have permanent work rights with no restrictions", 70], ["I am a Thai citizen", 18], ["I require a visa", 8],
  ["I have a temporary work visa", 4]];
const LEVELS = ["Key Stage 3", "IGCSE / GCSE", "AS / A-Level", "IB SL / HL"];
export const HEADS = [["Gift", ["English Literature", "Economics", "Computer Science", "Business Studies", "Psychology", "History", "Thai",
  "ICT", "Geography", "French", "Biology"]], ["Mimi", ["Chemistry"]], ["Peat", ["Mathematics"]], ["Ek", ["Mathematics", "Physics"]],
["Tito", ["EFL/ESL", "English Language"]], ["Aey", ["Computer Science"]]];
// The 17 final papers: ten in Mathematics, one each in seven other groups (production on 29 Nov 2026).
const HIRING_ROOMS = ["I learned (online)", "Hope (online)", "HR room"];
const FINAL_PAPERS = ["Mathematics", "Mathematics", "Mathematics", "Mathematics", "Mathematics", "Mathematics", "Mathematics", "Mathematics",
  "Mathematics", "Mathematics", "Physics", "Chemistry", "Biology", "Economics", "Computer Science", "EFL/ESL", "History"];

export function seeded(seed = 20261129) {
  let state = seed;
  const rand = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const weighted = (pairs) => {
    let r = rand() * pairs.reduce((sum, [, w]) => sum + w, 0);
    for (const [value, w] of pairs) if ((r -= w) < 0) return value;
    return pairs[0][0];
  };
  return { rand, weighted, int: (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1)) };
}

/** Every table row the hiring pages read, as the database driver returns them (timestamps are Date objects). */
export function buildWorld(nowIso = METRICS_NOW) {
  const now = Date.parse(nowIso);
  const { rand, weighted, int } = seeded();
  // A second, separate stream for the long texts, so the rows the reports count stay the same as before.
  const words = seeded(7).rand;
  const prose = (chars) => {
    let text = "";
    while (text.length < chars) text += (text ? " " : "") + VOCAB[Math.floor(words() * VOCAB.length)];
    return text[0].toUpperCase() + text.slice(1, chars).trimEnd() + ".";
  };
  const at = (daysAgo) => new Date(now - daysAgo * DAY);
  const stages = STAGE_COUNTS.flatMap(([stage, n]) => Array(n).fill(stage));
  for (let i = stages.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [stages[i], stages[j]] = [stages[j], stages[i]];
  }
  const w = { candidates: [], bookings: [], papers: [], mocks: [], outbox: [], audit: [], decisions: [], stageEntries: [], onboarding: [] };
  let auditId = 0;
  const log = (candidateId, action, when, detail = {}) =>
    w.audit.push({ id: ++auditId, actor: "worker@example.test", action, candidateId, detail, createdAt: when });
  const mail = (c, key, kind, sent, status = "sent") => w.outbox.push({
    id: "o-" + w.outbox.length, key: c.id + ":" + key, candidateId: c.id, kind: "email", status, error: status === "failed" ? "Sample delivery failure." : null,
    sentAt: status === "sent" ? sent : null, createdAt: new Date(+sent - 600_000), payload: { to: c.email, subject: kind, workflowStage: key.split(":")[0] === "pre-screen" ? "pre_screen" : "onsite_invited" },
  });
  const result = () => weighted([["met", 55], ["partial", 25], ["not_met", 15], ["unknown", 5]]);
  // Text lengths are set so GET /api/hiring is about 8.9 MB, as in production on 29 Nov 2026 (a reason runs 300 to 600 characters, evidence about 100, a brief about 80).
  const criteria = (ids, reason = 330) => ids.map((id) => ({ id, result: result(), evidence: prose(100), reason: prose(reason), brief: prose(80) }));
  let activeTracker = 0, finalIndex = 0;
  stages.forEach((stage, i) => {
    const id = "c" + String(i).padStart(3, "0");
    const last = LAST[(7 * (i % 40) + 6 * Math.floor(i / 40)) % 25];
    const name = i % 3 === 0 ? `Sample ${FIRST[i % 40]} ${MIDDLE[i % 8]} ${last}-${JOINED[i % 7]}` : `Sample ${FIRST[i % 40]} ${last}`;
    const subject = weighted(SUBJECTS);
    const subjects = rand() < 0.1 ? [subject, weighted(SUBJECTS)].filter((s, k, all) => all.indexOf(s) === k) : [subject];
    const age = stage === "new" ? rand() * 14 : ACTIVE.has(stage) ? 5 + rand() * 40 : 10 + rand() * 74;
    const created = at(age);
    const scored = !(stage === "new" && rand() < 0.25);
    // 25 active people came from the old tracker: the funnel leaves them out, the dashboard keeps them.
    const tracker = ACTIVE.has(stage) && stage !== "new" && activeTracker < 25 && rand() < 0.2;
    if (tracker) activeTracker++;
    const replied = ["onsite_invited", "onsite_booked", "paper_passed", "mock_invited", "mock_booked", "hired", "rejected", "no_booking"].includes(stage)
      || (stage === "review" && rand() < 0.5) || (stage === "stopped" && rand() < 0.15);
    const preAt = new Date(+created + int(1, 3) * DAY);
    const replyAt = new Date(Math.min(+preAt + int(1, 4) * DAY, now - DAY));
    const visitStage = ["onsite_invited", "onsite_booked", "paper_passed", "mock_invited", "mock_booked", "hired", "rejected"].includes(stage);
    const uni = rand() < 0.25 ? 0.9 : rand() < 0.5 ? 0.6 : 0.2;
    const answers = {
      sourceRow: 0, submittedAt: replyAt.toISOString(), degree: "Bachelor's", field: subject, subjects: subjects.join(", "), curricula: "IGCSE, A-Level",
      yearGroups: "Year 7, Year 8, Year 9, Year 10 (IGCSE), Year 11 (IGCSE), Year 12 (AS Level), Year 13 (A Level)", english: "Advanced (C1)", englishEvidence: "", experience: weighted([["1-2 years", 3], ["3-5 years", 4], ["5+ years", 3]]),
      portfolio: "", availability: "Weekend Morning, Weekend Afternoon, Weekday Evening (after 17:00), Weekday Afternoon (after 15:00)",
      weeklyHours: String(int(6, 25)), motivation: prose(800), teachingApproach: prose(450),
    };
    const c = {
      id, seekApplicationId: tracker ? null : "seek-" + id, seekJobId: weighted([["91110001", 5], ["91110002", 3], ["91110003", 2]]), sourceIds: [],
      applicantId: tracker ? "tracker-" + id : null, trackerHash: tracker ? "hash-" + id : null, name,
      email: `${name.slice(7).toLowerCase().replace(/[^a-z]+/g, ".")}.${id}@example.test`,
      phone: rand() < 0.7 ? "08" + String(10_000_000 + i * 7919).slice(0, 8) : null, stage, previouslyContacted: stage === "stopped" && rand() < 0.3,
      workRightsConfirmed: null, workRightsAnswer: weighted(RIGHTS), visitSubject: visitStage ? subject : null,
      preScreenRepliedAt: replied ? replyAt : null, preScreenResubmitted: false,
      resumePath: rand() < 0.92 ? `hiring/resumes/${id}.pdf` : null, resumeName: id + ".pdf", resumeType: rand() < 0.85 ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      resumeSha256: null, resumeSize: int(40_000, 900_000), resumeStoredAt: created, profileHash: scored ? "ph-" + id : null,
      profileAssessment: scored ? {
        criteria: criteria(["degree", "subject", "curriculum", "teaching", "english"]), subjects: subjects.map((s) => ({ subject: s, evidence: prose(240), relevant: true })),
        universities: [{ name: "Sample University " + (i % 12), evidence: prose(90), completedDegree: true }],
        schools: [{ name: "Sample Secondary School " + (i % 30), evidence: prose(60), country: "TH" }],
        summary: prose(1400), briefSummary: prose(130),
      } : null,
      universityAssessment: scored ? { name: "Sample University " + (i % 12), rank: 100 + (i % 12) * 37, reason: prose(90), country: "TH", edition: "2025-2026",
        sources: [{ url: `https://example.test/rankings/sample-university-${i % 12}`, title: "Sample ranking list" }], fraction: uni, catalogHash: "ch-" + "0".repeat(60) } : null,
      preScreen: replied ? answers : null, preScreenHash: replied ? "pre-" + id : null,
      preScreenAssessment: replied ? { criteria: criteria(["degree", "subject", "curriculum", "teaching", "english", "written"], 480), subjects: subjects.map((s) => ({ subject: s, evidence: prose(240), relevant: true })),
        universities: [], schools: [], summary: prose(1900), briefSummary: prose(130) } : null,
      queueManual: false, softRejectedAt: stage === "soft_rejected" ? new Date(+created + DAY) : null, broughtBackAt: null,
      softRejectedFrom: stage === "soft_rejected" ? "new" : null, softRejectedNote: null,
      callReview: stage === "pre_screen" && rand() < 0.2 ? { good: { at: at(int(2, 9)).toISOString(), by: "staff@example.test" }, tries: [] } : null,
      preScreenOverride: null, subjects, paperPassedSubjects: ["paper_passed", "mock_invited", "mock_booked", "hired"].includes(stage) ? [subject] : [],
      paperWaiver: null, paperPassedAt: ["paper_passed", "mock_invited", "mock_booked", "hired"].includes(stage) ? new Date(Math.min(+replyAt + 8 * DAY, now - DAY)) : null,
      paperRecordedBy: null, inviteExpiresAt: stage === "onsite_invited" ? new Date(now + int(2, 9) * DAY) : null, reviewNote: null, revision: int(1, 6),
      createdAt: created, updatedAt: new Date(Math.min(now - 3_600_000, +created + rand() * (now - created))), hasSourceText: true,
    };
    w.candidates.push(c);
    // Stage history, the funnel's waits and stays.
    const path = ["new"];
    if (replied || ["pre_screen", "no_reply"].includes(stage)) path.push("pre_screen");
    if (visitStage || stage === "no_booking") path.push("onsite_invited");
    if (["onsite_booked", "paper_passed", "mock_invited", "mock_booked", "hired", "rejected"].includes(stage)) path.push("onsite_booked");
    if (["mock_booked", "hired"].includes(stage)) path.push("mock_booked");
    if (path.at(-1) !== stage) path.push(stage);
    const step = (now - DAY - +created) / Math.max(1, path.length);
    path.forEach((s, k) => w.stageEntries.push({ candidateId: id, stage: s, enteredAt: new Date(+created + k * step) }));
    if (c.seekApplicationId) log(id, "source-import", created, { source: "seek" });
    if (stage === "soft_rejected") log(id, "soft-reject", c.softRejectedAt, { score: int(30, 74), threshold: 75 });
    if (stage === "stopped") log(id, "stop", at(int(1, 60)));
    if (stage === "no_reply") log(id, "no-reply", at(int(1, 30)));
    if (stage === "no_booking") log(id, "no-booking", at(int(1, 30)));
    if (path.includes("pre_screen")) {
      log(id, "pre-screen-release", preAt);
      mail(c, "pre-screen", "Your BeGifted tutor application", preAt, rand() < 0.01 ? "failed" : "sent");
    }
    if (path.includes("onsite_invited")) {
      const invited = new Date(Math.min(+replyAt + DAY, now - 3_600_000));
      log(id, "invite_onsite", invited);
      mail(c, "visit-invite:1", "Book your BeGifted visit", invited);
    }
    // Visits: a paper (test) booking and a mock booking, some past, some to come.
    const booked = ["onsite_booked", "paper_passed", "mock_invited", "mock_booked", "hired", "rejected"].includes(stage);
    if (booked) {
      const past = stage !== "onsite_booked" || rand() < 0.45;
      const day = past ? -int(1, 20) : int(0, 12);
      const start = new Date(now + day * DAY + int(-2, 4) * 3_600_000);
      const head = HEADS.find(([, list]) => list.includes(subject))?.[0] ?? "Gift";
      const status = past && rand() < 0.05 ? "no_show" : "confirmed";
      // A weekend test gets one of the hiring rooms (rooms.ts); a weekday visit has no room field, as the server sends it.
      const weekend = [0, 6].includes(new Date(+start + 7 * 3_600_000).getUTCDay());
      w.bookings.push({ id: id + "e", candidateId: id, kind: "paper", status, startTime: start, endTime: new Date(+start + 2 * 3_600_000), visitId: id + "v",
        interviewerKey: null, subjects: [subject], createdAt: new Date(+start - 4 * DAY), ...(weekend && { room: HIRING_ROOMS[w.bookings.length % 3] }) });
      if (stage !== "onsite_booked" || rand() < 0.6) {
        const mockDay = stage === "mock_booked" ? int(-3, 10) : stage === "onsite_booked" ? day + int(0, 6) : day + int(0, 3);
        const mockStart = new Date(now + mockDay * DAY + 3 * 3_600_000);
        w.bookings.push({ id: id + "m", candidateId: id, kind: "mock", status: "confirmed", startTime: mockStart, endTime: new Date(+mockStart + 3_600_000),
          visitId: stage === "mock_booked" ? null : id + "v", interviewerKey: head, subjects: [subject], createdAt: new Date(+mockStart - 5 * DAY) });
      }
      // Paper results: 17 final ones (done, marked), the rest still marking, to check, failed or not uploaded.
      if (past && status === "confirmed" && stage !== "onsite_booked" && finalIndex < FINAL_PAPERS.length && rand() < 0.5) {
        const group = FINAL_PAPERS[finalIndex++];
        const passed = stage !== "rejected";
        const levels = group === "Mathematics" ? LEVELS.slice(0, int(1, 3)) : [LEVELS[1]];
        const questions = levels.flatMap((level) => [1, 2, 3, 4].map((n) => {
          const max = 10;
          const marks = passed ? int(8, 10) : int(3, 8);
          return { id: level[0] + n, level, marks, max, reason: "Sample mark reason.", attempted: true, readable: true, points: [] };
        }));
        // One of the 17 has no ATS assessment and one waits for a head's paper check, so the backtest pairs 15 (production).
        if (finalIndex === FINAL_PAPERS.length) Object.assign(c, { profileAssessment: null, universityAssessment: null });
        w.papers.push({ id: "p-" + id, candidateId: id, bookingId: id + "e", subject: group, source: "ai", status: "done", fileId: "f-" + id,
          updatedAt: new Date(+start + DAY), createdAt: new Date(+start + 3_600_000), markSchemeUsed: true, history: null, error: null, changedBy: null,
          marks: { missingPages: null, comment: "Sample marking comment.", questions } });
      } else if (past && status === "confirmed" && rand() < 0.35) {
        const status2 = weighted([["marking", 3], ["needs_check", 2], ["failed", 1]]);
        w.papers.push({ id: "p-" + id, candidateId: id, bookingId: id + "e", subject, source: "ai", status: status2, fileId: "f-" + id,
          updatedAt: new Date(+start + DAY), createdAt: new Date(+start + 3_600_000), markSchemeUsed: true, history: null,
          error: status2 === "failed" ? "Sample marking failure." : null, changedBy: null, marks: status2 === "needs_check" ? { missingPages: null, comment: "Sample.", questions: [{ id: "I1", level: "IGCSE / GCSE", marks: 7, max: 10, reason: "Sample.", attempted: true, readable: false, points: [] }] } : null });
      }
      if (["mock_booked", "hired", "rejected"].includes(stage) && rand() < 0.6) {
        const items = Object.fromEntries(["accuracy", "concepts", "clarity", "presentation", "interaction", "pace", "organization", "materials", "formative", "feedback"]
          .map((key) => [key, int(6, 10)]));
        w.mocks.push({ id: "m-" + id, candidateId: id, bookingId: id + "m", subject, source: "ai", status: "done", fileId: "fm-" + id, updatedAt: at(int(1, 15)),
          createdAt: at(int(1, 15)), history: null, error: null, changedBy: null, rubric: { comments: "Sample rubric comment.", items, stressTest: { listens: true, explains: true, plan: true } } });
        log(id, "mock-rubric-submitted", at(int(1, 10)));
      }
    }
    // Old tracker papers: history only, no marks. The paper page counts them as excluded.
    if (stage === "stopped" && rand() < 0.15) w.papers.push({ id: "pt-" + id, candidateId: id, bookingId: null, subject, source: "tracker", status: "done", fileId: null,
      updatedAt: at(int(30, 80)), createdAt: at(int(30, 80)), markSchemeUsed: false, error: null, changedBy: null, marks: null,
      history: { outcome: "Pass", passedSubjects: subject, levels: "IGCSE", date: "15 Oct 2026" } });
    if (stage === "hired" || stage === "rejected") {
      const decided = at(int(1, 20));
      const decisionId = "d-" + id;
      w.decisions.push({ id: decisionId, candidateId: id, decision: stage === "hired" ? "hire" : "reject", status: "sent", outboxKey: `${id}:result:${decisionId}`,
        decidedBy: "staff@example.test", emailSubject: "Your BeGifted application", emailBody: "", reason: "Sample reason.", createdAt: decided, sentAt: new Date(+decided + 3_600_000) });
      mail(c, "result:" + decisionId, "Your BeGifted application", new Date(+decided + 3_600_000));
      log(id, "head-decision", decided, { decision: stage === "hired" ? "hire" : "reject", bookingId: id + "m", reason: "Sample head reason.", head: "Kru Peat", offer: "part_time" });
      // 12 of 15 hires have signed and sent the form; 3 are still in "Offer and contract".
      if (stage === "hired" && w.onboarding.length < 12)
        w.onboarding.push({ candidateId: id, decisionId, signedAt: new Date(+decided + 2 * DAY), submittedAt: new Date(+decided + 3 * DAY) });
    }
  });
  // Two near-miss papers sent to a head: one open, one done.
  const near = w.papers.filter((p) => p.status === "done" && p.marks).slice(0, 2);
  near.forEach((p, k) => {
    log(p.candidateId, "paper-check-requested", at(3 - k), { resultId: p.id, subject: p.subject, head: "Peat", percent: 72.5, line: true });
    if (k === 1) log(p.candidateId, "paper-check-done", at(1), { resultId: p.id, subject: p.subject, head: "Peat", percent: 81, passed: true });
  });
  // Owner selections on the ATS page.
  w.candidates.filter((c) => c.stage === "new" && c.profileAssessment).slice(0, 6).forEach((c, k) =>
    log(c.id, "owner-selection", at(k + 1), { selectedDate: at(k + 1).toISOString().slice(0, 10), decision: k % 2 ? "skip" : "invite", university: c.universityAssessment.name,
      priorScore: String(60 + k), priorScoreDate: at(k + 2).toISOString().slice(0, 10), decisionCutoff: "75", snapshotScore: String(62 + k), snapshotDate: at(k + 1).toISOString().slice(0, 10) }));
  // The worker last ran 2.4 hours ago with automation on, so the worker-age notice shows as it does in production.
  w.settings = { id: "default", revision: 48, workerAt: at(0.1), workerError: null, updatedAt: at(1),
    workerSummary: { scanned: 1460, imported: 6, remaining: 3, folders: [{ status: "Inbox", count: 120, imported: 117 }, { status: "Prescreen", count: 54, imported: 54 }, { status: "Not Suitable", count: 900, imported: 0 }] },
    config: {
      connectedEmail: "fixture@example.test", enabled: true, profileThreshold: 75, preScreenThreshold: 50, callThreshold: null,
      seekJobs: [{ jobId: "91110001", label: "Sample tutor ad", active: true }, { jobId: "91110002", label: "Sample science ad", active: true }, { jobId: "91110003", label: "Sample English ad", active: false }],
      interviewers: HEADS.map(([canonicalKey, subjects]) => ({ canonicalKey, email: canonicalKey.toLowerCase() + "@example.test", subjects })),
      paperPassRules: SUBJECTS.flatMap(([subject]) => ["Key Stage 3", "IGCSE / GCSE", "AS / A-Level", "IB SL / HL", "AP", "Other"].map((level) => ({ subject, level, percent: 80 }))),
    } };
  return w;
}

const pick = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k]]));
const not = (c) => c.applicantId === null;

/**
 * The rows a query of the real server code gets, chosen by the table it reads and the names it selects. The SQL itself is
 * not run, so filters are applied here by hand; each branch says which query it answers. Unknown queries return [].
 */
export function rowsFor(w, table, keys, unknown = []) {
  const has = (...names) => names.every((n) => keys.includes(n));
  const candidate = (id) => w.candidates.find((c) => c.id === id);
  switch (table) {
    case "hiring_settings": return [w.settings];
    case "hiring_stage_entries": return w.stageEntries.map((e) => ({ candidateId: e.candidateId, stage: e.stage, at: e.enteredAt }));
    case "hiring_candidates":
      // currentFunnel(): people, tracker rows filtered out as its WHERE does.
      if (has("waiver", "seek")) return w.candidates.filter(not).map((c) => {
        const form = w.onboarding.find((f) => f.candidateId === c.id);
        return { ...pick(c, ["id", "name", "email", "profileAssessment", "universityAssessment", "workRightsAnswer", "phone", "stage", "subjects", "visitSubject", "revision", "resumePath", "resumeType"]),
          waiver: c.paperWaiver, seek: !!c.seekApplicationId || c.sourceIds.length > 0, filteredAt: c.softRejectedAt, broughtBackAt: c.broughtBackAt,
          hasPaperScore: w.papers.some((p) => p.candidateId === c.id && p.marks), hasInterviewScore: w.mocks.some((m) => m.candidateId === c.id && m.rubric),
          signedDecision: form?.decisionId ?? null, confirmedSigned: form?.signedAt ?? null, callComplete: !!c.callReview?.good,
          answered: !!c.preScreen && !!c.preScreenRepliedAt, replyAt: c.preScreenRepliedAt, passAt: c.paperPassedAt };
      });
      // atsOutcomes(): decided people, or anyone with an app paper or mock.
      if (has("confirmed")) return w.candidates.filter((c) => ["hired", "rejected"].includes(c.stage)
        || w.papers.some((p) => p.candidateId === c.id && p.source !== "tracker") || w.mocks.some((m) => m.candidateId === c.id))
        .map((c) => ({ ...pick(c, ["id", "name", "stage", "profileAssessment", "universityAssessment", "workRightsAnswer"]),
          confirmed: w.decisions.some((d) => d.candidateId === c.id && d.status === "sent" && (d.decision === "hire") === (c.stage === "hired")) }));
      if (has("total")) return [{ total: w.candidates.filter((c) => c.stage === "soft_rejected").length }];
      break;
    case "hiring_bookings":
      if (has("start", "created")) return w.bookings.map((b) => ({ id: b.id, candidateId: b.candidateId, kind: b.kind, visitId: b.visitId, status: b.status, start: b.startTime, end: b.endTime, created: b.createdAt }));
      if (has("startTime", "endTime") && keys.length === 3) return [];
      break;
    case "hiring_audit":
      if (keys.length === 0) return w.audit.filter((a) => a.action.startsWith("paper-check-")).sort((a, b) => b.createdAt - a.createdAt);
      if (has("action", "detail", "at")) return w.audit.map((a) => ({ candidateId: a.candidateId, action: a.action, at: a.createdAt, detail: a.detail }));
      if (has("key", "type")) return [];
      if (has("snapshotScore")) return w.audit.filter((a) => a.action === "owner-selection").map((a) => ({ id: a.id, name: candidate(a.candidateId).name, ...a.detail }));
      break;
    case "hiring_outbox":
      if (has("to", "subject")) return w.outbox.map((o) => ({ candidateId: o.candidateId, status: o.status, sent: o.sentAt, created: o.createdAt, key: o.key, to: o.payload.to, subject: o.payload.subject }));
      if (has("key", "status", "sentAt") && keys.length === 3) return w.outbox.map((o) => pick(o, ["key", "status", "sentAt"]));
      break;
    case "hiring_decisions":
      if (has("decisionId", "name")) return w.decisions.filter((d) => d.decision === "hire").sort((a, b) => b.createdAt - a.createdAt).map((d) => {
        const c = candidate(d.candidateId);
        return { decisionId: d.id, candidateId: c.id, name: c.name, visitSubject: c.visitSubject, subjects: c.subjects, key: d.outboxKey };
      });
      if (has("decision", "at")) return w.decisions.map((d) => ({ candidateId: d.candidateId, decision: d.decision, at: d.sentAt }));
      if (has("decisionId", "type")) return w.decisions.filter((d) => d.decision === "hire").map((d) => ({ decisionId: d.id, type: "part_time" }));
      break;
    case "hiring_onboarding": return w.onboarding.map((f) => pick(f, ["candidateId", "decisionId", "submittedAt"]));
    case "hiring_paper_results":
      if (has("marks", "updatedAt") && keys.length === 6) return w.papers.filter((p) => p.source !== "tracker").map((p) => pick(p, ["id", "candidateId", "subject", "status", "marks", "updatedAt"]));
      break;
    case "hiring_mock_results":
      if (has("rubric") && keys.length === 3) return w.mocks.map((m) => pick(m, ["candidateId", "subject", "rubric"]));
      break;
  }
  unknown.push(`${table}(${keys.join(",")})`);
  return [];
}

/**
 * A stand-in for the Drizzle database: every builder call returns the same chain, and awaiting it gives
 * `resolve(tableName, selectedKeys)`. No SQL is built or sent.
 */
export function fakeDb(resolve, tableName) {
  const chain = (fields) => {
    let table = null;
    const query = new Proxy(function chainTarget() {}, {
      get(_target, key) {
        if (key === "then") return (ok, fail) => Promise.resolve().then(() => resolve(table, Object.keys(fields ?? {}))).then(ok, fail);
        if (key === "from") return (source) => { table = tableName(source); return query; };
        if (typeof key === "symbol") return undefined;
        return () => query;
      },
    });
    return query;
  };
  return { select: chain, with: () => ({ select: chain }), $with: () => ({ as: () => ({}) }) };
}

/** The Capacity tab's own read (`/api/hiring?capacity=1`), populated: demand joined, busy blocks, tutors, a few to review. */
export function capacityPayload(nowIso = METRICS_NOW) {
  const { rand, int } = seeded(11);
  const day = (d) => new Date(Date.parse(nowIso) - d * DAY).toISOString().slice(0, 10);
  const round = (x) => Math.round(x * 10) / 10;
  const hours = (given, booked) => ({ given, booked, remaining: round(given - booked), outside: 0, utilization: given ? booked / given : null });
  const keys = ["weekday", "saturday", "sunday"];
  const tutors = [], needsReview = [], subjects = [], needs = [];
  SUBJECTS.forEach(([subject], k) => {
    const pool = [];
    for (let n = int(2, 5); n > 0; n--) {
      const given = int(10, 30), idle = rand() < 0.08, booked = idle ? 0 : round(given * (0.35 + rand() * 0.6));
      const key = `tutor-${k}-${n}`;
      const row = { ...hours(given, booked), key, name: `Kru Sample ${String.fromCharCode(65 + k)}${n}`, subjects: [subject], idle, leave: rand() < 0.2 ? int(1, 4) : 0,
        leaveUnknown: false, issues: [], busy: Object.fromEntries(keys.map((b) => [b, { given: round(given / 3), booked: round(booked / 3) }])) };
      if (k % 5 === 4 && n === 1) needsReview.push({ ...row, issues: ["completeness"] });
      else { tutors.push(row); pool.push(row); }
    }
    const working = pool.filter((t) => !t.idle);
    const blocks = keys.map((key) => {
      const given = round(working.reduce((sum, t) => sum + t.busy[key].given, 0)), booked = round(given * (0.45 + rand() * 0.5));
      const hire = given && booked > 0.75 * given ? Math.ceil((booked - 0.75 * given) / ((0.75 * given) / working.length)) : 0;
      return { key, given, booked, used: given ? booked / given : null, givers: working.length, hire };
    });
    const tightest = blocks.slice().sort((a, b) => b.hire - a.hire || b.used - a.used)[0];
    const months = [int(2, 14), int(2, 14), int(2, 14)];
    const started = months[0] + months[1] + months[2];
    const demand = { subject, onHiringList: true, started, months, active: int(10, 80),
      levels: [["IGCSE / GCSE", 0.45], ["AS / A-Level", 0.3], ["Key Stage 3", 0.25]].map(([level, share]) => ({ level, started: Math.round(started * share) })) };
    const hire = Math.max(...blocks.map((b) => b.hire));
    needs.push({ subject, wiseSubjects: [subject], hiring: true, rank: 0, tutors: working.length, tutorKeys: working.map((t) => t.key), idle: pool.filter((t) => t.idle).map((t) => t.name),
      review: needsReview.filter((t) => t.subjects[0] === subject).length, blocks, hire, status: hire ? "hire" : tightest.used >= 0.6 ? "watch" : "enough",
      tightest: tightest.key, demand, score: started * tightest.used });
    const sum = pool.reduce((acc, t) => ({ given: acc.given + t.given, booked: acc.booked + t.booked }), { given: 0, booked: 0 });
    subjects.push({ ...hours(round(sum.given), round(sum.booked)), subject, hiringSubject: subject, hiring: true, rank: k + 1, tutors: pool.length, tutorKeys: pool.map((t) => t.key),
      bookedHere: round(sum.booked * 0.9), levels: [{ ...hours(round(sum.given / 2), round(sum.booked / 2)), curriculum: "Cambridge", level: "IGCSE", tutors: pool.length }] });
  });
  needs.sort((a, b) => b.score - a.score).forEach((n, i) => { n.rank = i + 1; });
  const other = ["General Science", "Other or not known"].map((subject) => ({ subject, onHiringList: false, started: int(3, 12), months: [int(1, 4), int(1, 4), int(1, 4)], active: int(5, 20), levels: [] }));
  const totals = tutors.reduce((acc, t) => ({ given: acc.given + t.given, booked: acc.booked + t.booked }), { given: 0, booked: 0 });
  return { from: day(-1), to: day(-28), weeks: 4, syncedAt: nowIso, stale: false, totals: { ...hours(round(totals.given), round(totals.booked)), tutors: tutors.length },
    needs, demand: { from: day(89), to: day(0), subjects: other, started: needs.reduce((n, x) => n + x.demand.started, 0) + other.reduce((n, x) => n + x.started, 0), unknown: 3 },
    subjects, tutors, needsReview, unidentified: 2.5 };
}
