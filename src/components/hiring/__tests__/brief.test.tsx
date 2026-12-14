import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The brief fetches itself again with the router; a server render here has no router to give it.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { ITEM_MAX, RUBRIC, RUBRIC_ITEMS, type MockRubric } from "@/lib/hiring/marking-sheet";
import { ANSWER_LABELS } from "@/lib/hiring/model";
import { BriefGone, InterviewerBrief } from "../brief";
import { BriefDecision } from "../brief-decision";

const answers = Object.fromEntries(ANSWER_LABELS.map(([key]) => [key, `answer for ${key}`]));
const brief = {
  name: "Ann <Example>",
  subject: "Physics",
  exam: "Monday 2 November at 10:00–12:00",
  mock: "Monday 2 November at 12:00–13:00",
  interviewer: "Peat",
  location: "BeGifted office",
  answers: { sourceRow: 2, submittedAt: "x", ...answers, motivation: "Line one\nLine two", portfolio: "" },
  resume: "pdf",
  rubric: null,
  form: "open",
  mockEnded: true,
} as unknown as Parameters<typeof InterviewerBrief>[0]["brief"];
const html = (patch: Partial<typeof brief> = {}) =>
  renderToStaticMarkup(<InterviewerBrief brief={{ ...brief, ...patch }} resumeUrl="/api/hiring/brief/t/resume" rubricUrl="/api/hiring/brief/t/rubric" decisionUrl="/api/hiring/brief/t/decision" />);
const rubric: MockRubric = {
  items: Object.fromEntries(RUBRIC_ITEMS.map((id) => [id, 9])) as MockRubric["items"],
  comments: "Clear lesson.",
};

describe("InterviewerBrief", () => {
  it("shows the visit facts, every answer with its label, and a résumé link that opens a new tab", () => {
    const page = html();
    expect(page).toContain("Ann &lt;Example&gt;");
    for (const text of ["Physics", "10:00–12:00", "12:00–13:00", "Peat", "BeGifted office"]) expect(page).toContain(text);
    for (const [key, label] of ANSWER_LABELS) {
      expect(page).toContain(label);
      if (key !== "motivation" && key !== "portfolio") expect(page).toContain(`answer for ${key}`);
    }
    expect(page).toContain("Line one\nLine two");
    expect(page).toContain("No answer");
    expect(page).toContain('href="/api/hiring/brief/t/resume" target="_blank" rel="noreferrer"');
    expect(page).toContain("Open résumé (PDF), opens in a new tab");
  });

  it("says so when there is no file, no exam row or no reply, and names a Word file as a download", () => {
    expect(html({ resume: null })).toContain("No résumé file is stored");
    expect(html({ resume: null })).not.toContain("/resume");
    expect(html({ resume: "docx" })).toContain("Download résumé (Word)");
    expect(html()).toContain(">Exam<");
    expect(html({ exam: null })).not.toContain(">Exam<");
    expect(html({ answers: null })).toContain("no pre-screen reply");
  });

  it("shows the score form before and during the mock, and the recommendation only after it, with score choices for each item", () => {
    const wait = html({ form: "wait", mockEnded: false });
    // Before the mock the files lead; from its start, or with scores or a closed form, the sheet does.
    expect(wait).toContain('data-mode="prepare"');
    expect(html({ form: "wait", mockEnded: false, mockStarted: true } as never)).toContain('data-mode="score"');
    expect(wait).toContain("Decide after the mock ends.");
    expect(wait).not.toContain("Goes to Gift for final review.");
    expect(wait.indexOf("Check now")).toBeLessThan(wait.indexOf("Candidate files"));
    // Closed early by admin: no "ask admin" alarm, the same wait for the recommendation.
    const closedEarly = html({ form: "closed", mockEnded: false, recommendationBlock: null });
    expect(closedEarly).not.toContain("Ask BeGifted admin");
    expect(closedEarly).toContain("Decide after the mock ends.");
    expect(closedEarly).not.toContain("Send scores during the mock");
    expect(closedEarly).not.toContain("Goes to Gift for final review.");
    const closed = html({ form: "closed", recommendationReady: true });
    expect(closed).toContain("Scores are recorded. Ask admin to edit scores.");
    expect(closed).not.toContain('type="radio"');
    // One pair of words, Hire and Reject, and under each button what it sends.
    expect(closed).toMatch(/>Hire<\/button><p[^>]*>Goes to Gift for final review\.<\/p>/);
    expect(closed).toMatch(/>Reject<\/button><p[^>]*>Emails a rejection to the candidate\.<\/p>/);
    expect(closed.indexOf("Goes to Gift for final review.")).toBeLessThan(closed.indexOf("Candidate files"));
    expect(closed).not.toContain("Yes, send");
    expect(closed).not.toContain("queue");
    // The reject note and its reasons show only after Reject is chosen. A head can still add words for Gift to a Hire.
    expect(closed).not.toContain("Reason (at least 5 letters)");
    expect(closed).toContain("Note for Gift (optional)");
    const page = html();
    expect(page).not.toContain("<select");
    for (const { part, items } of RUBRIC) {
      expect(page).toContain(part);
      for (const [, label] of items) {
        expect(page).toContain(`aria-label="${label}, 1 to ${ITEM_MAX}"`);
        expect(page).toContain(`aria-label="${label}: what each level means"`);
      }
    }
    // One box to type the score in for each item, empty, with a number keypad on a phone (Kevin, 30 Nov 2026).
    expect(page).not.toContain('type="range"');
    expect(page.match(/inputMode="numeric"[^>]*data-score-box="[a-z]+" value=""/g)).toHaveLength(RUBRIC_ITEMS.length);
    // The school's required-checks question was removed (Kevin, 25 Nov 2026).
    expect(page).not.toContain('type="radio"');
    expect(page.match(/type="checkbox"/g)).toHaveLength(3);
    expect(page).not.toContain("Suggested score");
    expect(page).not.toContain("required checks");
    expect(page).toContain(">14 left</button>");
    expect(page).not.toContain("/140");
    // The line about a send shows at the send, not over an empty sheet.
    expect(page).not.toContain("You can edit scores until you decide.");
    expect(page).toMatch(/<span>Notes<\/span><textarea/);
    // The level names show once, above the buttons, and no level text shows until the head opens an item.
    expect(page.split("Needs improvement")).toHaveLength(2);
    expect(page).not.toContain("All information provided is accurate");
    expect(page).toContain("Question bank");
    expect(page).toContain("19% on their most recent physics test");
    expect(page).toContain("Send scores");
    expect(page).not.toContain("Scores sent");
    expect(page).toContain("Send your scores first.");
    expect(page).not.toContain("Reason (at least 5 letters)");
    expect(page).not.toContain("Goes to Gift for final review.");
  });

  it("gives Gift a decision with an offer letter choice on her own mock, not a recommendation", () => {
    const page = renderToStaticMarkup(<InterviewerBrief owner brief={{ ...brief, form: "closed", recommendationReady: true }} resumeUrl="/r" rubricUrl="/s" decisionUrl="/d" />);
    expect(page).toContain("Your decision");
    expect(page).toContain("Offer letter");
    expect(page).toContain("Part-time tutor");
    // With no letter chosen the line under Hire says what is missing.
    expect(page).toMatch(/aria-disabled="true"[^>]*>Hire<\/button><p[^>]*>Choose an offer letter first\.<\/p>/);
    expect(page).not.toContain("Goes to Gift for final review.");
    // After the mock, with the form closed, the view button names the decision.
    expect(page).toContain(">Decide</button>");
    // From the LINE link with no session of hers, the page sends her to sign in first.
    const signedOut = renderToStaticMarkup(<InterviewerBrief owner signIn="/login?callbackUrl=%2Fhiring%2Fbrief%2Ft" brief={{ ...brief, form: "closed", recommendationReady: true }} resumeUrl="/r" rubricUrl="/s" decisionUrl="/d" />);
    expect(signedOut).toContain('href="/login?callbackUrl=%2Fhiring%2Fbrief%2Ft"');
    expect(signedOut).toContain("Sign in to send the offer");
    expect(signedOut).not.toContain(">Hire</button>");
    expect(renderToStaticMarkup(<InterviewerBrief owner brief={{ ...brief, form: "wait", mockEnded: false }} resumeUrl="/r" rubricUrl="/s" decisionUrl="/d" />)).toContain("Decide after the mock ends.");
  });

  it.each([
    ["checking", "Scores are being checked.", true],
    ["admin", "Ask BeGifted admin to check the scores.", false],
  ] as const)("shows the %s instruction above the files and hides the recommendation", (recommendationBlock, message, retry) => {
    const page = html({ form: "closed", recommendationReady: false, recommendationBlock });
    expect(page.split(message)).toHaveLength(2);
    expect(page.indexOf(message)).toBeLessThan(page.indexOf("Candidate files"));
    expect(page.includes(">Check again</button>")).toBe(retry);
    expect(page).not.toContain("Goes to Gift for final review.");
    expect(page).not.toContain(">Reject</button>");
  });

  it("shows a summary of the interviewer's sent scores", () => {
    const page = html({ rubric });
    // One unit on every screen: the review packet shows the mock as a percent.
    expect(page).toContain("Scores sent · <strong>90%</strong>");
    expect(page).toContain("Edit scores");
    expect(page).toContain('id="recommendation"');
    expect(page).toContain(">Reject</button>");
    // Her own notes show again beside the decision.
    expect(page).toContain("“Clear lesson.”");
    // And her 14 scores, by name.
    expect(page.match(/<dt>[^<]+<\/dt><dd>9<\/dd>/g)).toHaveLength(RUBRIC_ITEMS.length);
    expect(page).not.toContain('type="radio"');
  });

  it("shows the saved total and locks the scores when the recommendation is recorded", () => {
    const page = html({ form: "open", decision: "hire", rubric });
    expect(page).toContain("<strong>90%</strong>");
    expect(page).toContain("Ask admin to edit scores.");
    expect(page).not.toContain("Edit scores");
    expect(page).not.toContain("Go to mock scores");
    expect(page).toMatch(/<p role="status"[^>]*tabindex="-1"><strong>Hire\.<\/strong> Kevin prepares the review for Gift\. To change it, ask Kevin\./i);
  });

  it("shows the sending status and locks the reason while the recommendation is sent", () => {
    const page = renderToStaticMarkup(
      <BriefDecision sent={null} onSent={() => {}} url="/api/hiring/brief/t/decision" hasScores
        unsent={false} pending="recommendation" setPending={() => {}} />,
    );
    expect(page).toMatch(/<p role="status"[^>]*>Sending…<\/p>/);
    expect(page).toMatch(/>Hire<\/button>/);
    expect(page.match(/<button[^>]*\bdisabled=""/g)).toHaveLength(2);
    expect(page).toMatch(/<textarea[^>]*\bdisabled=""/);
  });

  it("shows the résumé score in parts only when the candidate has one, and the paper tab only with a graded paper", () => {
    const page = html({ ats: { score: 72.5, parts: [{ name: "Degree", earned: 7.5, max: 15 }, { name: "University", earned: 15, max: 15 }], penalty: 5 }, gradedPaper: true });
    expect(page).toContain("<strong>72.5/100</strong>");
    expect(page).toContain(">7.5/15<");
    expect(page).toContain(">−5<");
    expect(page).toContain(">Paper</button>");
    expect(html()).not.toContain("ATS score");
    expect(html()).not.toContain(">Paper</button>");
    expect(html({ ats: { score: 80, parts: [], penalty: 0 } })).not.toContain("Work rights");
  });

  it("gives one message for a dead link", () => {
    expect(renderToStaticMarkup(<BriefGone />)).toContain("invalid or has expired");
  });
});
