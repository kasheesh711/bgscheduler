import { PART_TIME_TITLE, partTimeHtml } from "./offer-letters";
import { readFile } from "node:fs/promises";
import { canTeachUpTo, ITEM_MAX, RUBRIC, rubricItems, rubricTotals, type LevelResult } from "./marking-sheet";
import { STRESS_ELEMENTS } from "./rubric-guide";
import type { ReviewPacket } from "./final-review";
import { PROFILE_CRITERIA, VALUE } from "./scoring";

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const date = (value: Date | string) => new Date(value).toLocaleDateString("en-GB", {
  timeZone: "Asia/Bangkok", day: "numeric", month: "long", year: "numeric",
});
/** The final reviewer's reader shows only this short date: how old the packet is. */
const shortDate = (value: Date | string) => new Date(value).toLocaleDateString("en-GB", { timeZone: "Asia/Bangkok", day: "numeric", month: "short" });
const points = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const percent = (value: number) => Math.min(100, Math.max(0, value));
const chip = (result: LevelResult) => `<span class="chip ${result === "passed" ? "pass" : result === "not_passed" ? "below" : ""}">${{
  passed: "Pass", not_passed: "Not passed", pass_mark_missing: "No pass mark", not_done: "Not done",
}[result]}</span>`;
const criterionNames = PROFILE_CRITERIA;
const criterionResults = { met: "Met", partial: "Partly", not_met: "Not met", unknown: "Unknown" };
const stackColors = ["#2a78d6", "#eb6834", "#199e70", "#c98400", "#d96a97", "#008300"];

/** A summary tile shows a whole percent; the sections below keep the exact figures. The paper tile has no band word: its verdict is the pass result. */
function gauge(value: number, target: number | null = null, band = true) {
  const arc = "M21 56a45 45 0 0 1 90 0";
  const tick = (position: number, target = false) =>
    `<line class="${target ? "target" : "scale-tick"}" x1="${target ? 104 : 107}" y1="56" x2="116" y2="56" transform="rotate(${percent(position) * 1.8 - 180} 66 56)"/>`;
  return `<div class="gauge">
<svg viewBox="0 0 132 62" aria-hidden="true">
<path d="${arc}" class="gauge-track"/>
${value > 0 ? `<path d="${arc}" class="gauge-fill" pathLength="100" stroke-dasharray="${percent(value)} 100"/>` : ""}
${[0, 25, 50, 75, 100].map((value) => tick(value)).join("")}${target === null ? "" : tick(target, true)}
</svg><div class="gauge-ends" aria-hidden="true"><span>0</span><span>100</span></div>
<p class="gauge-value"><strong>${value}%</strong></p>
</div>${band ? `<p class="band">${value >= 80 ? "Strong" : value >= 60 ? "Fair" : "Low"}</p>` : ""}`;
}

type Criterion = ReviewPacket["evidence"]["ats"]["criteria"][number];

function radar(criteria: Criterion[]) {
  const spokes = Object.entries(criterionNames).map(([id, name], index) => {
    const angle = index * 2 * Math.PI / 5;
    const point = (radius: number) => [
      +(144 + radius * Math.sin(angle)).toFixed(2),
      +(116 - radius * Math.cos(angle)).toFixed(2),
    ] as const;
    const result = criteria.find((entry) => entry.id === id)?.result ?? "unknown";
    return { name, point, result, vertex: point(68 * VALUE[result]) };
  });
  return `<svg class="radar" viewBox="0 0 288 214" role="group" aria-label="ATS criteria radar">
${[17, 34, 51, 68].map((radius) => `<polygon class="radar-grid" points="${spokes.map(({ point }) => point(radius).join(",")).join(" ")}"/>`).join("")}
${spokes.map(({ point }) => {
  const [x, y] = point(68);
  return `<line class="radar-grid" x1="144" y1="116" x2="${x}" y2="${y}"/>`;
}).join("")}
<polygon class="radar-fill" points="${spokes.map(({ vertex }) => vertex.join(",")).join(" ")}"/>
${spokes.map(({ name, point, result, vertex: [x, y] }, index) => {
  const [labelX, labelY] = point(84);
  const anchor = index === 0 ? "middle" : index <= 2 ? "start" : "end";
  return `<circle class="radar-dot" cx="${x}" cy="${y}" r="4.5"/>
<text x="${labelX}" y="${labelY - 9}" text-anchor="${anchor}">${escape(name)}<tspan x="${labelX}" dy="16">${escape(criterionResults[result])}</tspan></text>`;
}).join("")}</svg>`;
}

function atsBreakdown(ats: ReviewPacket["evidence"]["ats"], atsScore: string) {
  const { weights, prestige, penalty } = ats;
  if (!weights || prestige === undefined || penalty === undefined) return "";
  const parts = Object.entries(criterionNames).map(([id, name]) => {
    const max = weights[id as keyof typeof criterionNames];
    const criterion = ats.criteria.find((entry) => entry.id === id);
    const result = criterion?.result ?? "unknown";
    return { name, status: criterionResults[result], max, earned: max * VALUE[result], evidence: criterion?.evidence };
  });
  parts.push({ name: "University", status: "", max: weights.prestige, earned: weights.prestige * prestige, evidence: undefined });
  // A packet stored before the high-school part has no weight for it and keeps its old rows.
  if (weights.school) parts.push({ name: "High school", status: "", max: weights.school, earned: weights.school * (ats.school ?? 0), evidence: undefined });
  const gross = parts.reduce((sum, part) => sum + part.earned, 0);
  const barWidth = 304;
  const barX = (value: number) => 8 + barWidth * percent(value) / 100;
  let cursor = 0;
  const segments = parts.map(({ earned }, index) => {
    if (earned <= 0) return "";
    const start = cursor;
    cursor += earned;
    return `<rect x="${barX(start)}" y="2" width="${barX(cursor) - barX(start)}" height="14" fill="${stackColors[index]}"/>
${start > 0 ? `<path class="stack-gap" d="M${barX(start)} 2v14"/>` : ""}`;
  }).join("");
  const netX = barX(ats.score);
  return `<div class="ats-points"><h3>Weighted points</h3>
<p class="score"><strong>Total</strong><strong class="num">${escape(atsScore)}</strong></p>
<svg class="stack" viewBox="0 0 320 26" aria-hidden="true">
<defs><pattern id="lost-points" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0v6"/></pattern></defs>
${segments}
${gross < 100 ? `<rect class="stack-ghost" x="${barX(gross)}" y="2" width="${barX(100) - barX(gross)}" height="14"/>
<rect x="${barX(gross)}" y="2" width="${barX(100) - barX(gross)}" height="14" fill="url(#lost-points)"/>
${gross > 0 ? `<path class="stack-gap" d="M${barX(gross)} 2v14"/>` : ""}` : ""}
${penalty > 0 ? `<path class="penalty-marker" d="M${netX} 18l-5 7h10z"/>` : ""}
</svg><div class="stack-ends" aria-hidden="true"><span>0</span><span>100</span></div>
<ul class="stack-key">
${parts.map(({ name, status, earned, max, evidence }, index) => {
  const row = `<i style="background:${stackColors[index]}"></i><span>${escape(name)}${status ? ` · ${escape(status)}` : ""}</span><span class="num">${points.format(earned)} / ${points.format(max)}</span>`;
  return `<li>${evidence ? `<details><summary>${row}</summary><p class="copy">${escape(evidence)}</p></details>` : row}</li>`;
}).join("")}
${gross < 100 ? `<li><i class="ghost-key"></i><span>Lost points</span><span class="num">${points.format(100 - gross)}</span></li>` : ""}
${penalty > 0 ? `<li><i class="penalty-key"></i><span>Work-rights penalty</span><span class="num">−${points.format(penalty)}</span></li>` : ""}
</ul></div>`;
}

function bullet(score: number, target: number | null) {
  return `<svg class="bullet" viewBox="0 0 400 16" preserveAspectRatio="none" aria-hidden="true">
<rect class="bullet-base" x="4" y="3" width="392" height="10" rx="2"/>
<path class="bullet-band" d="M239.2 3h78.4v10h-78.4z"/>
<path class="bullet-band strong" d="M317.6 3H394q2 0 2 2v6q0 2-2 2h-76.4z"/>
${score > 0 ? `<rect class="bullet-score" x="4" y="6" width="${percent(score) * 3.92}" height="4" rx="1.5"/>` : ""}
${target === null ? "" : `<line class="target" x1="${4 + percent(target) * 3.92}" x2="${4 + percent(target) * 3.92}" y1="0" y2="16"/>`}
</svg>`;
}

const mockTicks = [1, 4, 7, ITEM_MAX];
const mockX = (value: number) => 8 + (value - 1) * 104 / (ITEM_MAX - 1);
function mockPlot(score: number | null) {
  return `<svg class="dot-plot" viewBox="0 0 120 26" preserveAspectRatio="none" aria-hidden="true">
${mockTicks.map((tick) => `<line class="dot-grid" x1="${mockX(tick)}" x2="${mockX(tick)}" y1="0" y2="26"/>`).join("")}
${score == null ? "" : `<path class="dot-ring" d="M${mockX(score)} 13h0"/><path class="dot" d="M${mockX(score)} 13h0"/>`}
</svg>`;
}

export async function reviewDocument(packet: ReviewPacket, resume: string, paper: string) {
  const logo = await readFile("public/brand/logo-horizontal.png", "base64");
  const font = await readFile("public/brand/hiring/geist-latin-400-normal.woff2", "base64");
  const fontLicense = await readFile("public/brand/hiring/geist.txt", "utf8");
  const value = packet.evidence;
  const { ats, paper: sheet, mock, recommendation } = value;
  const mockTotals = rubricTotals(mock.rubric);
  const mockUsed = new Set<string>(rubricItems(mock.rubric));
  const atsValue = Math.round(ats.score * 10) / 10;
  const atsScore = atsValue.toFixed(1);
  const breakdown = atsBreakdown(ats, `${atsScore} / 100`);
  const paperExact = sheet?.max ? sheet.total / sheet.max * 100 : 0;
  const levels = sheet?.levels.filter(({ max }) => max > 0) ?? [];
  const paperTarget = levels.length === 1 ? levels[0].passPercent : null;
  // A score just under the pass mark must not round up to it and read as a pass (79.6% with a pass mark of 80%).
  const paperPercent = paperTarget !== null && paperExact < paperTarget ? Math.min(Math.round(paperExact), Math.ceil(paperTarget) - 1) : Math.round(paperExact);
  // With more than one level, the tile names the highest level passed. The rows below show every level.
  // Every level she sat shows under the tiles with its pass mark, so a failed level is not hidden behind "Pass".
  // A level under its pass mark never shows a rounded percent that reaches it (79.96% with a pass mark of 80%).
  const sat = levels.filter(({ result }) => result !== "not_done");
  const levelLines = sat.length > 1 ? `<table class="levels"><caption>Paper levels</caption>${sat.map((level) => {
    const under = level.passPercent !== null && level.result !== "passed" && level.percent >= level.passPercent;
    return `<tr><th scope="row">${escape(level.level)}</th><td class="num">${under ? Math.floor(level.scored / level.max * 1000) / 10 : escape(level.percent)}%</td><td class="meta num">${level.passPercent === null ? "" : `Pass mark ${escape(level.passPercent)}%`}</td><td>${chip(level.result)}</td></tr>`;
  }).join("")}</table>` : "";
  const teachUpTo = sheet?.result === "passed" && levels.length > 1 ? canTeachUpTo(levels.filter(({ result }) => result === "passed").map(({ level }) => level)) : null;
  return `<!doctype html>
<html lang="en" data-begifted-look="private-office"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hiring review | ${escape(value.name)}</title>
<style>
/* ${fontLicense} */
@font-face{font-family:Geist;src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:400;font-display:swap}
:root{--page:#f7f3ec;--surface:#fffcf7;--ink:#17243b;--muted:#515e6d;--line:#ded8ce;--accent:#ff7518}
*{box-sizing:border-box}body{max-width:800px;margin:0 auto;padding:40px 24px 56px;background:var(--page);color:var(--ink);font:15px/1.5 Geist,Arial,sans-serif;overflow-wrap:anywhere}
header{padding-bottom:22px;border-bottom:1px solid var(--line)}
[data-inline] body{padding:14px 20px 40px}[data-inline] section{padding:16px 0}
/* Beside the decision the summary fits a small laptop screen (1024 x 768): the head's words, three scores, every paper level. */
[data-inline] header{padding-bottom:6px}[data-inline] .summary{padding-top:8px}
[data-inline] .summary h2{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
[data-inline] .head-says{margin-bottom:8px;padding:8px 14px}[data-inline] .head-says p{font-size:19px}[data-inline] .head-says blockquote{margin-top:2px;font-size:15px}
[data-inline] .tile{padding:6px 4px}[data-inline] .gauge{max-width:96px}[data-inline] .gauge-ends{display:none}
[data-inline] .levels{margin-top:6px}[data-inline] .levels th{white-space:nowrap}[data-inline] .levels th,[data-inline] .levels td{padding-block:2px}
[data-inline] .levels th,[data-inline] .levels td:not(:last-child){padding-right:8px}[data-terms] .offerLink,[data-terms] #offer{display:none}.files .jump{display:none}[data-inline] .files .jump{display:inline-flex}
/* The final reviewer's reader (data-reviewer): a one-line masthead, so the head's words and the scores show first. Who sent
   the packet is no use to her. HR's copy and the zip keep the full masthead. */
[data-reviewer] header{display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;padding-bottom:10px}[data-reviewer] header img{width:104px}
[data-reviewer] header p{margin:0}[data-reviewer] .candidate{font-size:18px}[data-reviewer] .offerLink{flex-basis:100%}
[data-reviewer] .eyebrow,[data-reviewer] .sent{display:none}
.sent-short{display:none}[data-reviewer] .sent-short{display:block}
[data-reviewer] h1{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
img{width:145px;height:auto}h1{font-size:clamp(32px,7vw,53px);font-weight:400;line-height:1.08;letter-spacing:-.035em;margin:16px 0 8px}em{font-style:normal}
.candidate{font-size:21px}h2{font-size:22px;margin:0 0 12px;break-after:avoid}h3{font-size:15px;margin:0;break-after:avoid}
p{margin:7px 0}section{padding:22px 0;border-bottom:1px solid var(--line)}
.eyebrow{margin-top:20px;color:var(--muted);text-transform:uppercase;letter-spacing:.12em;font-size:12px}
.meta{color:var(--muted)}.copy{white-space:pre-wrap}.num{font-variant-numeric:tabular-nums}
svg{display:block;width:100%;height:auto}
.target{stroke:var(--accent);stroke-width:3;vector-effect:non-scaling-stroke}
.head-says{margin:0 0 12px;padding:12px 16px;background:#fff0e2;border-radius:9px;break-inside:avoid}
.head-says p{margin:0;font-size:22px;line-height:1.25}.head-says blockquote{margin:4px 0 0;font-size:17px}
.tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;break-inside:avoid}
.tile{padding:10px;background:var(--surface);border:1px solid var(--line);border-radius:9px;text-align:center}
.tile h3{font-weight:600}.tile p{margin:0}
.gauge{margin:0 auto;max-width:148px}
.gauge-track,.gauge-fill{fill:none;stroke-width:6}
.gauge-track{stroke:var(--line)}.gauge-fill{stroke:var(--ink)}
.scale-tick{stroke:var(--muted);stroke-width:1}
.gauge-ends,.stack-ends{display:flex;justify-content:space-between;color:var(--muted);font-size:12px;line-height:1}
.gauge-ends span,.stack-ends span{white-space:nowrap}
.stack-ends{padding-inline:2.5%;margin-bottom:8px}
.gauge-value{white-space:nowrap;font-size:12px}
.gauge-value strong{font-size:clamp(20px,3.6vw,26px);font-weight:600;letter-spacing:-.05em}
.band{font-size:13px;font-weight:600}
.tile .paper-detail{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:2px 6px;margin-top:4px;font-size:12px}
.levels{width:100%;margin-top:8px;border-collapse:collapse;font-size:12px;break-inside:avoid}
.levels caption{padding-bottom:2px;color:var(--muted);text-align:left}
.levels th,.levels td{padding:3px 10px 3px 0;border-top:1px solid var(--line);font-weight:400;text-align:left;vertical-align:middle}
.levels th{font-weight:600}.levels td:last-child{padding-right:0;text-align:right}.levels td{white-space:nowrap}
.guide{display:flex;flex-wrap:wrap;gap:0 6px;color:var(--muted);font-size:12px}
.radar{max-width:340px;margin:auto}
.radar-grid{fill:none;stroke:var(--line);stroke-width:1}
.radar-fill{fill:var(--ink);fill-opacity:.10;stroke:var(--ink);stroke-width:2;stroke-linejoin:round}
.radar-dot{fill:var(--ink);stroke:var(--page);stroke-width:4;paint-order:stroke}
.radar text{fill:var(--ink);font-size:14px;font-weight:600}
.radar tspan{fill:var(--muted);font-size:13px;font-weight:400}
.ats-points{padding:12px 14px;background:var(--surface);border:1px solid var(--line);border-radius:9px;break-inside:avoid}
.score{display:flex;align-items:baseline;justify-content:space-between;gap:6px;flex-wrap:wrap;margin:2px 0 6px}
.score strong:last-child{font-size:32px;font-variant-numeric:normal;font-weight:600;letter-spacing:-.04em;line-height:1.2}
.stack-gap{stroke:var(--surface);stroke-width:2;vector-effect:non-scaling-stroke}
.stack-ghost,.ghost-key{fill:#ede7dd;background:#ede7dd}
#lost-points path{stroke:#b4aa9b;stroke-width:1.2}
.penalty-marker,.penalty-key{fill:var(--accent);background:var(--accent)}
.stack-key{margin:0;padding:0;list-style:none;font-size:13px}
.stack-key li,.stack-key summary{display:grid;grid-template-columns:10px minmax(0,1fr) auto;align-items:center;gap:7px}
.stack-key details{grid-column:1/-1;min-width:0;break-inside:avoid}
.stack-key summary{width:100%}
.stack-key summary::-webkit-details-marker{display:none}
.stack-key summary > span:not(.num)::after{content:"";display:inline-block;width:7px;height:7px;margin-left:7px;border:solid currentColor;border-width:0 2px 2px 0;vertical-align:2px;transform:rotate(45deg)}
.stack-key details[open] summary > span:not(.num)::after{transform:rotate(225deg);vertical-align:0}
.stack-key details p{margin-inline-start:17px}
.stack-key i{width:8px;height:8px;border-radius:2px}
.stack-key .penalty-key{clip-path:polygon(50% 0,100% 100%,0 100%);border-radius:0}
.evidence-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 12px;margin-top:10px}
.evidence-list > div{min-width:0;break-inside:avoid}
.evidence-list > div:has(details[open]){grid-column:1/-1}
.label{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 12px;margin:0 0 4px}
.metric{padding:6px 0;break-inside:avoid}
.bullet{height:16px}
.bullet-base{fill:#e9e3d9}.bullet-band{fill:#e1d9cc}.bullet-band.strong{fill:#d7cbb9}.bullet-score{fill:var(--ink)}
.chip{display:inline-block;width:fit-content;border-radius:99px;padding:1px 7px;background:#eae5dd;color:var(--ink);font-size:12px}
.chip.pass{background:#e3f1e7}.chip.below{background:#fce6d8}
.paperNote{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin:2px 0 0;font-size:13px}
.mock-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(90px,37%) 6ch;align-items:center;gap:0 12px}
.mock-row .num{text-align:right;white-space:nowrap}
.mock-axis{break-after:avoid;font-size:14px}
.axis-labels{grid-column:2;position:relative;height:20px;font-size:12px;color:var(--muted);white-space:nowrap}
.axis-labels span{position:absolute;transform:translateX(-50%)}
.rubric-group{break-inside:avoid;padding-bottom:8px}
.rubric-group h3{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:0 8px;padding:4px 0;border-bottom:1px solid var(--line)}
.rubric-group h3 span{color:var(--muted);font-size:12px;font-weight:400}
.mock-item{min-height:28px;font-size:14px}
.plot{position:relative;align-self:stretch}
.dot-plot{position:absolute;inset:0;height:100%}
.dot-grid{stroke:var(--line);stroke-width:1;vector-effect:non-scaling-stroke}
.dot-ring,.dot{stroke-linecap:round;vector-effect:non-scaling-stroke}
.dot-ring{stroke:var(--page);stroke-width:12}.dot{stroke:var(--ink);stroke-width:8}
.files{display:flex;flex-wrap:wrap;gap:0 8px;margin-top:7px}
a,summary{color:var(--ink);text-underline-offset:3px}a{display:inline-flex;align-items:center;min-height:44px;padding:6px 8px}
summary{width:fit-content;min-height:44px;padding:10px 0;cursor:pointer}details p{margin:0 0 7px}
@media screen{
.stack-key summary{font-size:16px}
  body{font-size:16px}
  .tile h3,.mock-item,.rubric-group h3 span{font-size:16px}
  .levels,.guide,.tile .paper-detail,.chip,.axis-labels,.gauge-ends,.gauge-value,.band,.paperNote,.stack-key,.stack-ends{font-size:14px}
  a:focus,summary:focus{outline:2px solid #14213d;outline-offset:2px}
}
@media screen and (width < 560px){
  [data-inline] body{padding-inline:12px}
  body{padding:24px 16px 40px}.evidence-list{grid-template-columns:repeat(2,minmax(0,1fr))}.tiles{gap:6px}.tile{padding:8px 4px}
  .mock-row{gap:0 8px}
}
@page{size:A4;margin:16mm}@media print{
  body{--page:#fff;background:var(--page);max-width:none;padding:0;font-size:13px;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  header{padding-bottom:8px}section{padding:8px 0}
  p{margin:4px 0}
  h1{font-size:40px;margin-top:8px}.eyebrow{margin-top:8px}h2{font-size:19px;margin-bottom:7px}
  .gauge{max-width:116px}.gauge-value strong{font-size:23px}
  .radar{max-width:260px}.metric{padding:3px 0}.mock-item{min-height:24px}
  .mock-section{break-inside:avoid}
  a,summary{min-height:0;padding:0}a{margin-right:8px}
}
</style>
</head><body><main>
<header><img alt="BeGifted Education" src="data:image/png;base64,${logo}">
<p class="eyebrow">Confidential</p>
<h1>Hiring <em>review</em></h1>
${packet.passMarkChanges ? `<p><strong>Pass marks changed after submission.</strong> ${escape(packet.passMarkChanges.join(", "))}. The scores are unchanged. This review uses the new pass marks.</p>` : ""}
<p class="candidate">${escape(value.name)}</p><p>${escape(value.subject)} tutor</p><p class="meta sent">${packet.id === "draft" ? "Preview. Not sent to Gift." : `Submitted ${date(packet.at)} by ${escape(packet.author)}`}</p>${packet.id === "draft" ? "" : `<p class="meta sent-short">Sent ${shortDate(packet.at)}</p>`}
<p class="offerLink"><a href="#offer" target="_self">View offer terms ↓</a></p></header>
<section class="summary"><h2>Assessment summary</h2>
<div class="head-says"><p><strong>${escape(recommendation.head)} says: Hire.</strong></p>${recommendation.reason ? `<blockquote class="copy">“${escape(recommendation.reason)}”</blockquote>` : ""}</div>
<div class="tiles">
<div class="tile"><h3>ATS</h3>${gauge(Math.round(atsValue))}</div>
<div class="tile"><h3>Paper</h3>${sheet ? `${gauge(paperPercent, paperTarget, false)}
<p class="paper-detail">${chip(sheet.result)}</p>
${teachUpTo ? `<p class="paper-detail">Can teach up to ${escape(teachUpTo).replaceAll("-", "\u2011")}</p>` : "" /* "A-Level" stays on one line */}
${paperTarget === null ? "" : `<p class="paper-detail meta">Pass mark ${escape(paperTarget)}%</p>`}` : `<p>Paper waived</p><p>${escape(value.paperWaiver?.reason ?? "")}</p>`}</div>
<div class="tile"><h3>Mock</h3>${gauge(mockTotals.percent)}</div>
</div>${levelLines}<p class="guide"><span role="group" aria-label="Score guide">Strong ≥80 · Fair 60 to under 80 · Low &lt;60</span></p>
<div class="files"><a href="${escape(resume)}">Original résumé</a>${sheet ? `<a href="${escape(paper)}">Marked exam</a>` : ""}<a class="jump" href="#paper-results" target="_self">Paper results ↓</a><a class="jump" href="#mock-scores" target="_self">Mock scores ↓</a></div></section>
<section><h2>${breakdown ? "ATS breakdown" : "Initial ATS assessment"}</h2>
${breakdown || `<p class="num">Score ${atsScore} / 100</p>${radar(ats.criteria)}
<div class="evidence-list">
${ats.criteria.map(({ id, result, evidence }) => {
  const name = (criterionNames as Record<string, string>)[id];
  if (!evidence && name) return "";
  const title = escape(name ?? id.replaceAll("_", " "));
  const status = name ? "" : ` · ${escape(criterionResults[result] ?? result)}`;
  return evidence
    ? `<div><details><summary>${title} evidence${status}</summary><p class="copy">${escape(evidence)}</p></details></div>`
    : `<div><strong>${title}</strong>${status}</div>`;
}).join("")}</div>`}</section>
<section id="paper-results"><h2>${sheet ? "Paper by level" : "Paper waiver"}</h2>
${value.paperWaiver ? `<p>${escape(value.paperWaiver.subject)} · ${escape(value.paperWaiver.by)} · ${escape(value.paperWaiver.at)}</p><p>${escape(value.paperWaiver.reason)}</p>` : ""}
${sheet ? `<p class="label"><strong>Total</strong><span class="num">${escape(sheet.total)} / ${escape(sheet.max)} · ${Math.floor(paperExact * 100) / 100}%</span></p>` : ""}
${levels.map((level) => `<div class="metric">
<p class="label"><span>${escape(level.level)}</span><span class="num">${escape(level.scored)} / ${escape(level.max)} · ${escape(level.percent)}%</span></p>
${bullet(level.scored / level.max * 100, level.passPercent)}
<p class="paperNote">${chip(level.result)}${level.passPercent === null ? "" : `<span class="meta num">Pass mark ${escape(level.passPercent)}%</span>`}</p></div>`).join("")}</section>
<section id="mock-scores" class="mock-section"><h2>Mock teaching rubric</h2>
<p class="label"><strong>Total</strong><span class="num">${escape(mockTotals.total)} / ${escape(mockTotals.max)} · ${mockTotals.percent}%</span></p>
<div class="mock-row mock-axis" aria-hidden="true"><div class="axis-labels">
${mockTicks.map((tick) => `<span style="left:${mockX(tick) / 120 * 100}%">${tick}</span>`).join("")}</div></div>
${RUBRIC.filter(({ items }) => items.some(([id]) => mockUsed.has(id))).map(({ part, items }) => {
  const scored = items.map(([id]) => mock.rubric.items[id]).filter((score) => score != null);
  const average = scored.length ? `${points.format(scored.reduce((sum, score) => sum + score, 0) / scored.length)} / ${ITEM_MAX}` : "—";
  return `<div class="rubric-group"><h3>${escape(part)} <span>Average ${escape(average)}</span></h3>
${items.map(([id, label]) => `<div class="mock-row mock-item">
<span>${escape(label)}</span><div class="plot">${mockPlot(mock.rubric.items[id] ?? null)}</div><span class="num">${escape(mock.rubric.items[id] ?? "—")} / ${ITEM_MAX}</span>
</div>`).join("")}</div>`;
}).join("")}
${mockUsed.has("hygiene") ? `<p class="meta">Stress Test ticks: ${escape(STRESS_ELEMENTS.filter(({ key }) => mock.rubric.stressTest?.[key]).map(({ label }) => label).join("; ") || "none")}</p>` : ""}
<p class="copy">${escape(mock.rubric.comments)}</p></section>
<section><h2>${value.call ? "Pre-screen call" : "Behavioural assessment"}</h2><p class="meta">${value.call ? `Call result recorded ${date(value.call)}` : "Written for the final review"}</p>
<p class="copy">${escape(packet.behavioral)}</p></section>
<section id="offer"><h2>Proposed offer letter</h2>${packet.offer.startsWith(PART_TIME_TITLE + "\n") ? partTimeHtml(packet.offer) : `<p class="copy">${escape(packet.offer)}</p>`}</section>
</main></body></html>`;
}
