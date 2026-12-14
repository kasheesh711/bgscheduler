import { describe, expect, it } from "vitest";
import type { ReviewPacket } from "../final-review";
import { computeSheet } from "../marking-sheet";
import { reviewDocument } from "../review-document";
// The weights before the high-school part (24 Nov 2026). These tests pin scores made with them.
const DEFAULT_WEIGHTS = { degree: 10, subject: 10, curriculum: 20, teaching: 20, english: 20, prestige: 20, school: 0 };

const paper = computeSheet({ questions: [
  { id: "1", level: "Key Stage 3", marks: 18, max: 20, reason: "Correct method", attempted: true, readable: true },
  { id: "2", level: "AS / A-Level", marks: 11, max: 20, reason: "Partial method", attempted: true, readable: true },
  { id: "3", level: "IB SL / HL", marks: 7, max: 20, reason: "Partial method", attempted: true, readable: true },
  { id: "4", level: "AP", marks: 0, max: 20, reason: "Blank", attempted: false, readable: true },
] }, new Map([["Key Stage 3", 80], ["AS / A-Level", 60]]));

const packet: ReviewPacket = {
  id: "packet", author: "hr@example.test", at: new Date("2026-11-19T03:00:00Z"), fingerprint: "synthetic",
  behavioral: "Adapted a lesson.", offer: "Start in December.",
  evidence: {
    name: `A <B> & "C" 'D'`, email: "candidate@example.test", subject: "Mathematics", resumeSha256: "synthetic", call: null,
    recommendation: { id: "head", head: "Kru Peat", reason: "Clear lesson." },
    ats: { score: 76.5, weights: DEFAULT_WEIGHTS, prestige: 0.525, penalty: 4,
      criteria: (["degree", "subject", "curriculum", "teaching", "english"] as const).map((id) => ({
        id, result: id === "english" ? "partial" : "met",
        evidence: id === "subject" ? "" : `Used <slides> & "notes" 'well'`, reason: "Source checked.",
      })) },
    paper: { id: "paper", fileId: "file", updatedAt: "2026-11-19T03:00:00Z", ...paper },
    mock: { id: "mock", total: 84, rubric: { comments: "Clear explanations.",
      items: { accuracy: 10, concepts: 10, clarity: 7, presentation: 7, interaction: 10, pace: 7, organization: 10, materials: 7, formative: 7, feedback: 9 },
    } },
  },
};

describe("review document", () => {
  it("adds the ATS parts and subtracts the penalty to show the stored total", async () => {
    const html = await reviewDocument(packet, "resume.pdf", "marked-exam.pdf");
    const ats = html.split("<h2>ATS breakdown</h2>")[1].split("</section>")[0];
    const parts = [...ats.matchAll(/<span class="num">([\d.]+) \/ ([\d.]+)/g)];
    const penalty = Number(ats.match(/Work-rights penalty<\/span><span class="num">−([\d.]+)/)?.[1]);
    expect(parts).toHaveLength(6);
    expect(parts.reduce((sum, part) => sum + Number(part[2]), 0)).toBe(100);
    expect(parts.reduce((sum, part) => sum + Number(part[1]), 0) - penalty).toBe(packet.evidence.ats.score);
    expect(ats).toContain(`<strong>Total</strong><strong class="num">${packet.evidence.ats.score.toFixed(1)} / 100</strong>`);
    expect(ats.match(/<svg class="stack"/g)).toHaveLength(1);
    expect(ats).toContain('<div class="stack-ends" aria-hidden="true"><span>0</span><span>100</span></div>');
    expect(ats).not.toContain('<svg class="radar"');
    const disclosures = [...ats.matchAll(/<details><summary>(.*?)<\/summary><p class="copy">(.*?)<\/p><\/details>/g)];
    expect(disclosures.map((match) => match[1].match(/<span>([^<]+)<\/span>/)?.[1])).toEqual([
      "Degree · Met", "Curriculum · Met", "Teaching · Met", "English · Partly",
    ]);
    expect(disclosures[0][1]).toMatch(/<span class="num">[\d.]+ \/ [\d.]+<\/span>/);
    expect(disclosures[0][2]).toBe("Used &lt;slides&gt; &amp; &quot;notes&quot; &#39;well&#39;");
    expect(ats).toContain("<span>Subject · Met</span>");
    expect(ats).not.toContain('class="evidence-list"');
    expect(ats).toContain('fill="url(#lost-points)"');
    expect(ats).toContain('<path class="penalty-marker"');
  });

  it("shows the stored pass result and each level's pass mark", async () => {
    const ats = { ...packet.evidence.ats, score: 79.5 };
    const html = await reviewDocument({ ...packet, evidence: { ...packet.evidence, ats } }, "resume.pdf", "marked-exam.pdf");
    const summary = html.split("<h2>Assessment summary</h2>")[1].split("</section>")[0];
    const levels = html.split("<h2>Paper by level</h2>")[1].split("</section>")[0];
    // The three tiles show whole percents. The exact figures stay in the sections below.
    expect([...summary.matchAll(/<p class="gauge-value"><strong>(\d+)%<\/strong><\/p>/g)].map((match) => match[1])).toEqual(["80", "45", "84"]);
    expect(summary).not.toMatch(/\d \/ \d/);
    expect(html).toContain('<strong class="num">79.5 / 100</strong>');
    expect(levels).toContain('<strong>Total</strong><span class="num">36 / 80 · 45%</span>');
    expect(html.split("<h2>Mock teaching rubric</h2>")[1]).toContain('<strong>Total</strong><span class="num">84 / 100 · 84%</span>');
    expect(summary).toMatch(/<h3>ATS<\/h3>[^]*?<strong>80%<\/strong><\/p>\s*<\/div><p class="band">Strong<\/p>/);
    // The paper tile gives one verdict: the pass result and the highest level passed, with no band word beside it.
    const paperTile = summary.split("<h3>Paper</h3>")[1].split("<h3>Mock</h3>")[0];
    expect(paperTile).toContain('<p class="paper-detail"><span class="chip pass">Pass</span></p>');
    expect(paperTile).toContain("Can teach up to Key Stage 3");
    expect(paperTile).not.toContain('class="band"');
    expect(summary).not.toContain("Level passed");
    // Under the tiles: every level she sat, with its percent, pass mark and result. A failed level is not hidden behind "Pass".
    const lines = [...summary.split('<table class="levels">')[1].split("</table>")[0].matchAll(/<tr>(.*?)<\/tr>/g)].map((row) => row[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    expect(lines).toEqual(["Key Stage 3 90% Pass mark 80% Pass", "AS / A-Level 55% Pass mark 60% Not passed", "IB SL / HL 35% No pass mark"]);
    expect(summary.indexOf('class="levels"')).toBeGreaterThan(summary.indexOf('class="tiles"'));
    expect(summary.match(/<path [^>]*class="gauge-track"/g)).toHaveLength(3);
    expect(summary).not.toContain('class="target"');
    expect(summary).toContain("Score guide");
    expect(levels).toContain("18 / 20 · 90%");
    expect(levels).toContain("Pass mark 80%");
    expect(levels).toContain(">Not passed</span>");
    const rows = levels.split('<div class="metric">');
    expect(rows.find((row) => row.includes(">Key Stage 3<"))).toContain('class="target" x1="317.6"');
    const noPassMark = rows.find((row) => row.includes(">IB SL / HL<"));
    expect(noPassMark).toContain(">No pass mark</span>");
    expect(noPassMark).not.toContain('class="target"');
    const notDone = rows.find((row) => row.includes(">AP<"));
    expect(notDone).toContain(">Not done</span>");
    expect(notDone).not.toContain('class="bullet-score"');
  });

  it("puts equal pass marks on the level charts only", async () => {
    const paper = { ...packet.evidence.paper!,
      levels: packet.evidence.paper!.levels.map((level) => ({ ...level, passPercent: 80 })) };
    const html = await reviewDocument({ ...packet, evidence: { ...packet.evidence, paper } }, "resume.pdf", "marked-exam.pdf");
    const summary = html.split("<h2>Assessment summary</h2>")[1].split("</section>")[0];
    const levels = html.split("<h2>Paper by level</h2>")[1].split("</section>")[0];
    expect(summary).not.toContain('class="target"');
    // The tile has no single pass mark; the lines under the tiles give each level's.
    expect(summary.split("<h3>Paper</h3>")[1].split("<h3>Mock</h3>")[0]).not.toContain("Pass mark 80%");
    expect(summary.match(/Pass mark 80%/g)).toHaveLength(3);
    expect(levels.match(/class="target"/g)).toHaveLength(4);
  });

  it("uses the displayed ATS score to select the band", async () => {
    const ats = { ...packet.evidence.ats, score: 59.99999999999999 };
    const html = await reviewDocument({ ...packet, evidence: { ...packet.evidence, ats } }, "resume.pdf", "marked-exam.pdf");
    const summary = html.split("<h2>Assessment summary</h2>")[1].split("</section>")[0];
    expect(summary).toMatch(/<h3>ATS<\/h3>[^]*?<strong>60%<\/strong><\/p>\s*<\/div><p class="band">Fair<\/p>/);
  });

  it("opens the summary with the head's recommendation and words", async () => {
    const html = await reviewDocument(packet, "resume.pdf", "marked-exam.pdf");
    const summary = html.split("<h2>Assessment summary</h2>")[1].split("</section>")[0];
    expect(summary.indexOf("<strong>Kru Peat says: Hire.</strong>")).toBeGreaterThan(-1);
    expect(summary.indexOf("Kru Peat says: Hire.")).toBeLessThan(summary.indexOf('class="tiles"'));
    expect(summary).toContain('<blockquote class="copy">“Clear lesson.”</blockquote>');
    expect(summary).not.toContain("<h3>Head</h3>");
    expect(summary).not.toContain("Yes");
    const silent = { ...packet.evidence, recommendation: { ...packet.evidence.recommendation, reason: "" } };
    expect(await reviewDocument({ ...packet, evidence: silent }, "resume.pdf", "marked-exam.pdf")).not.toContain("<blockquote");
  });

  it("shows the pass mark for one level, and never rounds a score up to it", async () => {
    const one = computeSheet({ questions: [{ id: "1", level: "Key Stage 3", marks: 199, max: 250, reason: "Method", attempted: true, readable: true }] },
      new Map([["Key Stage 3", 80]]));
    const html = await reviewDocument({ ...packet, evidence: { ...packet.evidence, paper: { ...packet.evidence.paper!, ...one } } }, "resume.pdf", "marked-exam.pdf");
    const paperTile = html.split("<h3>Paper</h3>")[1].split("<h3>Mock</h3>")[0];
    expect(paperTile).toContain("<strong>79%</strong>"); // 79.6%
    expect(paperTile).toContain('<span class="chip below">Not passed</span>');
    expect(paperTile).toContain("Pass mark 80%");
    expect(paperTile).toContain('class="target"');
    expect(paperTile).not.toContain("Can teach up to");
    expect(html).toContain("199 / 250 · 79.6%");
    // One level: the tile says it all, so there are no level lines.
    expect(html).not.toContain('<table class="levels">');
    // Two levels, one a hair under its pass mark: the line shows 79.9%, never 80%.
    const near = computeSheet({ questions: [
      { id: "1", level: "Key Stage 3", marks: 1999, max: 2500, reason: "Method", attempted: true, readable: true },
      { id: "2", level: "AS / A-Level", marks: 15, max: 20, reason: "Method", attempted: true, readable: true },
    ] }, new Map([["Key Stage 3", 80], ["AS / A-Level", 60]]));
    const two = await reviewDocument({ ...packet, evidence: { ...packet.evidence, paper: { ...packet.evidence.paper!, ...near } } }, "resume.pdf", "marked-exam.pdf");
    expect(two).toContain('<th scope="row">Key Stage 3</th><td class="num">79.9%</td><td class="meta num">Pass mark 80%</td><td><span class="chip below">Not passed</span></td>');
  });

  it("keeps every file link, and hides the sender line only in the final reviewer's reader", async () => {
    const html = await reviewDocument(packet, "resume.pdf", "marked-exam.pdf");
    for (const link of ['href="resume.pdf"', 'href="marked-exam.pdf"', 'href="#paper-results"', 'href="#mock-scores"', 'href="#offer"'])
      expect(html).toContain(link);
    expect(html).toContain('<section id="offer"><h2>Proposed offer letter</h2><p class="copy">Start in December.</p>');
    expect(html).toContain('<p class="meta sent">Submitted 19 November 2026 by hr@example.test</p>');
    expect(html).toContain("[data-reviewer] .eyebrow,[data-reviewer] .sent{display:none}");
    expect(html).not.toMatch(/<html[^>]*data-reviewer/); // only her reader adds it
    // Her reader still says how old the packet is, in one short fact with no address.
    expect(html).toContain('<p class="meta sent-short">Sent 19 Nov</p>');
    expect(html).toContain(".sent-short{display:none}[data-reviewer] .sent-short{display:block}");
    expect(await reviewDocument({ ...packet, id: "draft" }, "resume.pdf", "marked-exam.pdf")).not.toContain("sent-short\"");
  });

  it("shows the radar and folded evidence for an old packet without weighted points", async () => {
    const { score, criteria } = packet.evidence.ats;
    const html = await reviewDocument({ ...packet, evidence: { ...packet.evidence, ats: { score, criteria } } }, "resume.pdf", "marked-exam.pdf");
    const ats = html.split("<h2>Initial ATS assessment</h2>")[1].split("</section>")[0];
    expect([...ats.matchAll(/<summary>([^<]+)<\/summary>/g)].map((match) => match[1])).toEqual([
      "Degree evidence", "Curriculum evidence", "Teaching evidence", "English evidence",
    ]);
    expect(ats).toContain('<svg class="radar"');
    expect(ats).toContain("Score 76.5 / 100");
    expect(ats).not.toContain('<svg class="stack"');
  });

  it("plots all mock items and prints the scores and averages", async () => {
    const html = await reviewDocument(packet, "resume.pdf", "marked-exam.pdf");
    const mock = html.split("<h2>Mock teaching rubric</h2>")[1].split("</section>")[0];
    expect(mock.match(/<svg class="dot-plot"/g)).toHaveLength(10);
    expect(mock.match(/<path class="dot"/g)).toHaveLength(10);
    expect(mock.match(/<h3>/g)).toHaveLength(4);
    expect(mock).toContain("Average 9 / 10");
    expect(mock).toMatch(/Feedback Quality[^]*?<span class="num">9 \/ 10<\/span>/);
    expect(mock).toContain("Clear explanations.");
  });

  it("escapes the name and criterion evidence", async () => {
    const html = await reviewDocument(packet, "resume.pdf", "marked-exam.pdf");
    expect(html).toContain("A &lt;B&gt; &amp; &quot;C&quot; &#39;D&#39;");
    expect(html).toContain("Used &lt;slides&gt; &amp; &quot;notes&quot; &#39;well&#39;");
    expect(html).not.toContain("<slides>");
  });
});
