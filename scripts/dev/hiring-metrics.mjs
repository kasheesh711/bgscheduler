// Metrics mode of verify-hiring-screens.mjs: no acceptance checks. It opens each Hiring surface (A to F, PROMPT.md section 5)
// with the production-scale synthetic fixture at 1440, 390 and 320 px and writes metrics.json, screenshots, text dumps and
// summary.md. The server reports (current funnel, ATS outcomes, paper results) run their real code on fixture rows in
// Node; the pages run their real JSX in Chrome. Nothing here reaches a database, a vendor or a production page.
//
// Not for scores here: P3 (script bytes) and P1 of A to D come from the real Next build (.hillclimb harness routes.mjs,
// routes.json). This bundle is one esbuild file with no route splitting, and B to D send their data inside the HTML
// document, which only the real build has. Those fields are written as `...NotForScore` diagnostics.
//
// Raw colours (U4) count literal colours in the source files a surface draws (see `countColours`). A file may hold ONE
// chart palette, which is reported apart as chartPaletteColours: mark it with the comments `/* chart-palette */` and
// `/* end chart-palette */` (in TSX also `// chart-palette` and `// end chart-palette`), or name the const `CHART_PALETTE`.
import { createServer } from "node:http";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { chromium } from "playwright-core";
import { METRICS_NOW, buildWorld, capacityPayload, fakeDb, rowsFor } from "./hiring-metrics-fixture.mjs";

const VIEWPORTS = [[1440, 900], [390, 844], [320, 568]];
// The dashboard's other tabs (steps match with their number): [view, the neighbour tab the P5 tab change opens, ready]. Ready is the tab's useful content: an
// element that matches `selector` and whose text matches `text`, never the frame or a loading block.
const F_TABS = [
  ["assessment", "3Mock", { selector: "[data-workspace] :is(tbody tr, li, article)", text: "Sample " }],
  ["prescreen", "2Paper", { selector: "[data-workspace] :is(tbody tr, li, article, button)", text: "Sample " }],
  ["calls", "1Pre-screen", { selector: "[data-workspace] :is(h2, h3, p)", text: "^(Today’s calls|Nobody is waiting for a call)" }],
  ["visitday", "Capacity", { selector: "[data-workspace] :is(tbody tr, li)", text: "Sample " }],
  ["capacity", "Visit schedule", { selector: "[data-workspace] ol li button", text: "Hire|Enough|Nearly" }],
  ["seek", "1Pre-screen", { selector: "[data-workspace] [data-candidate]", text: "Sample " }],
  ["setup", "Visit schedule", { selector: "[data-workspace] input[type=number]", text: "" }],
];
const NEIGHBOUR = { "A-overview": "Capacity", ...Object.fromEntries(F_TABS.map(([view, next]) => [`F-${view}`, next])) };
// [record name, URL, page bundle, ready]. A's ready is the first candidate row (it holds an email), not the staffing table above it.
const SURFACES = [
  ["A-overview", "/hiring?view=overview", "dashboard", { selector: "[data-workspace] tbody tr", text: "@example\\.test" }],
  ["B-current-funnel", "/hiring/current-funnel", "funnel", { selector: "main li", text: "Log call" }],
  ["C-paper-results", "/hiring/paper-results", "paper", { selector: "main button[aria-label^='Inspect ']", text: "" }],
  ["D-ats-outcomes", "/hiring/ats-outcomes", "ats", { selector: "main p", text: "^Keep saved" }],
  ...F_TABS.map(([view, , ready]) => [`F-${view}`, `/hiring?view=${view}`, "dashboard", ready]),
];
const PAGES = {
  dashboard: "src/app/(app)/hiring/page.tsx",
  funnel: "src/app/(app)/hiring/current-funnel/page.tsx",
  paper: "src/app/(app)/hiring/paper-results/page.tsx",
  ats: "src/app/(app)/hiring/ats-outcomes/page.tsx",
};
// Where a surface's own content sits (P5 and P6 look for controls only here, not in the header or a hidden tab).
const CONTENT = { dashboard: "[data-workspace] > :not(header, [data-layout], [role=alert])", funnel: "main", paper: "main", ats: "main" };
// The shared shell stylesheets: counted once, as "shell", never inside a surface.
const SHELL = ["src/components/hiring/dashboard.module.css", "src/components/hiring/pipeline-nav.module.css"];
// One-click staff actions that post on the dashboard (each then reloads through the dashboard's `command()`).
const DASHBOARD_POSTS = /^(Save rules and setup|I have checked this|Back to automatic order)$/;

// Next.js parts with no server here. The components and pages stay real; only these modules are replaced.
const STUBS = {
  "next/navigation": `
    import { useSyncExternalStore } from "react";
    const change = "synthetic-url-change";
    const push = history.pushState.bind(history);
    history.pushState = (...args) => { push(...args); dispatchEvent(new Event(change)); };
    const subscribe = (fn) => { addEventListener(change, fn); addEventListener("popstate", fn); return () => { removeEventListener(change, fn); removeEventListener("popstate", fn); }; };
    const replaceUrl = window.history.replaceState.bind(window.history);
window.history.replaceState = (...args) => { replaceUrl(...args); window.dispatchEvent(new Event(change)); };
export const usePathname = () => useSyncExternalStore(subscribe, () => location.pathname);
export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));
    export const useRouter = () => ({ refresh() {}, push(href) { location.href = href; }, replace() {} });
    export const redirect = (href) => { throw new Error("redirect " + href); };`,
  "next/link": `import { createElement } from "react";
    export default function Link({ href, prefetch, scroll, replace, onNavigate, ...rest }) { return createElement("a", { href: String(href), ...rest }); }`,
  "next/font/google": "export const Instrument_Serif = () => ({ variable: '' });",
  "next-auth/react": "export const signIn = async () => {};",
  "@vercel/blob/client": "export const upload = async (pathname) => ({ pathname });",
  "server-only": "",
  // Server reads. Each gives the fixture's result of the real server function (computed in Node, see `serverData`).
  "@/lib/auth": "export const auth = async () => ({ user: { allowedPages: null, email: 'staff@example.test' } });",
  "@/lib/hiring/access": "export const requireHiringAdmin = async () => 'staff@example.test'; export const headKeyFor = async () => null;",
  "@/lib/hiring/service": "export const settings = async () => ({ row: null, config: window.__fixture.config }); export const resumeAts = (row) => window.__fixture.atsByCandidate[row.candidateId] ?? null;",
  "@/lib/hiring/paper-check": "export const paperChecks = async () => window.__fixture.paperChecks;",
  "@/lib/hiring/current-funnel": "export const currentFunnel = async () => window.__fixture.funnel;",
  "@/lib/hiring/ats-outcomes": "export const atsOutcomes = async () => window.__fixture.ats;",
  "@/lib/db": "export const getDb = () => window.__fixtureDb;",
};
const stubPlugin = (stubs) => ({ name: "metrics-stubs", setup(bundler) {
  const filter = new RegExp(`^(${Object.keys(stubs).map((k) => k.replace(/[/.@-]/g, "\\$&")).join("|")})$`);
  bundler.onResolve({ filter }, ({ path: id }) => ({ path: id, namespace: "metrics-stub" }));
  bundler.onLoad({ filter: /.*/, namespace: "metrics-stub" }, ({ path: id }) => ({ contents: stubs[id], resolveDir: process.cwd(), loader: "js" }));
} });

// The page's server tree, rendered as Next renders it: each async server component is awaited, then React draws the rest.
// The JSON size of the props handed to client components is kept as a diagnostic only: the real data cost is the HTML document (routes.json).
const ENTRY = (page, fixture) => `
import { cloneElement, isValidElement } from "react";
import { createRoot } from "react-dom/client";
import { getTableName } from "drizzle-orm";
import { fakeDb } from ${JSON.stringify(fixture)};
import Page from ${JSON.stringify(page)};
window.__fixture = JSON.parse(document.getElementById("fixture").textContent);
const revive = (row) => ({ ...row, updatedAt: row.updatedAt && new Date(row.updatedAt) });
window.__fixtureDb = fakeDb(() => window.__fixture.paperRows.map(revive), getTableName);
let propsBytes = 0;
async function server(node) {
  if (Array.isArray(node)) return Promise.all(node.map(server));
  if (!isValidElement(node)) return node;
  if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") return server(await node.type(node.props));
  if (typeof node.type === "function") {
    const { children, ...props } = node.props;
    propsBytes += new TextEncoder().encode(JSON.stringify(props)).length;
  }
  return node.props?.children === undefined ? node : cloneElement(node, undefined, ...[].concat(await server(node.props.children)));
}
const tree = await server(Page({}));
window.__propsBytes = propsBytes;
createRoot(document.getElementById("main")).render(tree);
`;

/** The real server reports on fixture rows, run in Node with a frozen clock. */
async function serverData(root) {
  const out = path.join(root, "node_modules/.cache/hiring-metrics/server.mjs");
  await build({
    stdin: { resolveDir: root, loader: "ts", contents: `
      export { currentFunnel } from "@/lib/hiring/current-funnel"; export { funnelView } from "@/lib/hiring/funnel-view"; export { atsOutcomes } from "@/lib/hiring/ats-outcomes";
      export { approvedOffers, resumeAts, settings } from "@/lib/hiring/service"; export { paperChecks } from "@/lib/hiring/paper-check";
      export { availabilityFraction, highSchoolFraction, highSchoolMatch, preScreenPoints, profileScore, workRightsAccepted, workRightsPenalty } from "@/lib/hiring/scoring";
      export { headWeekMocks } from "@/lib/hiring/limits"; export { FUNNEL_AUDIT_ACTIONS, windowStart } from "@/lib/hiring/funnel";
      export { listCandidate } from "@/lib/hiring/list-candidate";
      export { getTableName } from "drizzle-orm";` },
    bundle: true, outfile: out, packages: "external", platform: "node", format: "esm", tsconfig: path.join(root, "tsconfig.json"), logLevel: "error",
    plugins: [stubPlugin({ "server-only": "", "next/cache": "export const revalidateTag = () => {}; export const revalidatePath = () => {};",
      "@vercel/blob": "const none = async () => { throw new Error('No blob store in the metrics fixture.'); }; export const list = async () => ({ blobs: [], cursor: undefined }); export const get = none, put = none, del = none, head = none, copy = none;", "@/lib/db": "export const getDb = () => { throw new Error('No database in the metrics fixture.'); };" })],
  });
  const s = await import(`${out}?t=${Date.now()}`);
  const RealDate = Date;
  const fixed = RealDate.parse(METRICS_NOW);
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  };
  try {
    const now = new Date();
    const world = buildWorld();
    const unknown = [];
    const db = fakeDb((table, keys) => rowsFor(world, table, keys, unknown), s.getTableName);
    const { config } = await s.settings(db);
    const [funnel, ats, offers, checks] = await Promise.all([s.currentFunnel(db, now), s.atsOutcomes(db), s.approvedOffers(db), s.paperChecks(db, now)]);
    const atsByCandidate = Object.fromEntries(world.candidates.map((c) => [c.id, s.resumeAts(c, config)]));
    // The paper page's one query: final papers joined to their candidate, and the other papers counted by group.
    const byId = new Map(world.candidates.map((c) => [c.id, c]));
    const final = world.papers.filter((p) => p.status === "done" && p.marks);
    const excluded = new Map();
    for (const p of world.papers.filter((p) => !(p.status === "done" && p.marks))) {
      const key = [p.subject, p.status, p.source].join("|");
      excluded.set(key, { id: null, subject: p.subject, status: p.status, source: p.source, marks: null, updatedAt: null, records: (excluded.get(key)?.records ?? 0) + 1,
        candidateId: null, name: null, profileAssessment: null, universityAssessment: null, workRightsAnswer: null, preScreen: null });
    }
    const paperRows = [...final.map((p) => {
      const c = byId.get(p.candidateId);
      return { id: p.id, subject: p.subject, status: p.status, source: p.source, marks: p.marks, updatedAt: p.updatedAt, records: 1, candidateId: c.id, name: c.name,
        profileAssessment: c.profileAssessment, universityAssessment: c.universityAssessment, workRightsAnswer: c.workRightsAnswer, preScreen: c.preScreen };
    }), ...excluded.values()];
    const full = dashboardPayload(world, config, offers, checks, s, now);
    // GET /api/hiring sends list rows (the server's own listCandidate); the one-candidate read sends the full row.
    const payload = { ...full, candidates: full.candidates.map(s.listCandidate) };
    return { config, funnel, funnelView: s.funnelView(funnel), ats, atsByCandidate, paperRows, paperChecks: checks, payload, records: full.candidates, unknown,
      counts: { candidates: world.candidates.length, active: world.candidates.filter((c) => !["soft_rejected", "stopped", "no_reply", "no_booking", "rejected", "hired"].includes(c.stage)).length,
        funnelRows: funnel.rows.length, finalPapers: final.length, paperGroups: new Set(final.map((p) => ["EFL/ESL", "English Literature"].includes(p.subject) ? "English Language" : p.subject)).size,
        backtestPairs: ats.backtest.pairs.length } };
  } finally {
    globalThis.Date = RealDate;
  }
}

/**
 * GET /api/hiring as `dashboard()` shapes it. The candidate mapping mirrors the private `dashboardCandidate` in
 * src/lib/hiring/service.ts with its exported scoring functions; the other reads are filled from the same fixture rows.
 */
function dashboardPayload(w, config, offers, paperChecks, s, now) {
  const iso = (v) => (v instanceof Date ? v.toISOString() : v);
  const candidates = w.candidates.map((c) => {
    const parts = c.preScreenAssessment && c.preScreen ? s.preScreenPoints(c.preScreenAssessment, config.preScreenWeights, c.universityAssessment?.fraction ?? 0, s.availabilityFraction(c.preScreen)) : null;
    const penalty = s.workRightsPenalty(c.workRightsAnswer, config);
    return { ...c, queueManual: !!c.queueManual, workRightsConfirmed: undefined, resumePath: undefined, resumeSha256: undefined,
      resumeState: c.resumePath ? "available" : c.resumeStoredAt ? "deleted" : "none",
      profileScore: c.profileAssessment ? s.profileScore(c.profileAssessment, config.profileWeights, c.universityAssessment?.fraction ?? 0, penalty, s.highSchoolFraction(c.profileAssessment, config)) : null,
      highSchool: s.highSchoolMatch(c.profileAssessment?.schools, config.highSchools), preScreenScore: parts?.total ?? null, preScreenParts: parts, workRightsPenalty: penalty,
      workRightsAccepted: s.workRightsAccepted(c.workRightsAnswer, config.acceptedWorkRights), callInvited: false, callBooked: false };
  });
  const visits = w.bookings.filter((b) => b.kind === "paper" || b.kind === "mock");
  const clash = visits.find((b) => b.kind === "mock" && b.status === "confirmed" && b.interviewerKey && +b.startTime > +now);
  // The pre-screen queue: new people at or over the pass score, as the worker would release them (made up, not releaseQueue()).
  const queue = candidates.filter((c) => c.stage === "new" && (c.profileScore ?? 0) >= config.profileThreshold && c.workRightsAccepted)
    .sort((a, b) => b.profileScore - a.profileScore || a.id.localeCompare(b.id));
  const holds = Object.fromEntries(queue.map((c, i) => [c.id, i < 5 ? { funnel: "pre_screen", state: "next", position: 0, limit: null, subject: c.subjects[0] }
    : { funnel: "pre_screen", state: "held", position: i - 4, limit: i < 15 ? "perDay" : "perWeek", subject: c.subjects[0] }]));
  const decisions = w.decisions.map((d) => ({ id: d.id, candidateId: d.candidateId, decision: d.decision, status: d.status, outboxKey: d.outboxKey, decidedBy: d.decidedBy,
    emailSubject: d.emailSubject, emailBody: d.emailBody, reason: d.reason, createdAt: iso(d.createdAt), sentAt: iso(d.sentAt) }));
  const outbox = w.outbox.slice().sort((a, b) => b.createdAt - a.createdAt).map((o) => ({ id: o.id, key: o.key, candidateId: o.candidateId, kind: o.kind, status: o.status,
    error: o.error, sentAt: iso(o.sentAt), workflowStage: o.payload.workflowStage }));
  const audit = w.audit.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  const start = s.windowStart(now);
  const json = (v) => JSON.parse(JSON.stringify(v));
  return json({
    config, offers, papers: w.papers, mocks: w.mocks, decisions,
    library: config.interviewers.flatMap((h) => h.subjects).filter((x, i, all) => all.indexOf(x) === i).map((subject) => ({ id: "qp-" + subject, kind: "question_paper", subject, name: subject + ".pdf", status: "ready" })),
    markingSpend: { usd: 3.42, complete: true }, configSaved: true, configProblems: [],
    usage: { preScreen: { perDay: 3, perWeek: 11, waiting: 9, unbooked: 0, bySubject: {} }, onsite: { perDay: 1, perWeek: 3, waiting: 2, unbooked: 2, bySubject: {} } },
    holds, preScreenOrder: queue.map((c) => c.id), callOrder: [], headMocks: s.headWeekMocks(visits, now), heads: {},
    revision: w.settings.revision, workerAt: w.settings.workerAt, workerSummary: w.settings.workerSummary, workerError: null, writeGate: true,
    candidates, bookings: visits, assessmentCandidates: [], assessmentBookings: [], calls: [], missedCalls: [],
    headDecisions: w.audit.filter((a) => a.action === "head-decision").map((a) => ({ candidateId: a.candidateId, bookingId: a.detail.bookingId, decision: a.detail.decision,
      reason: a.detail.reason, head: a.detail.head, draftProblem: null, at: a.createdAt })),
    reviewPackets: [], paperChecks: paperChecks.map((c) => ({ ...c, headLabel: c.head && "Kru " + c.head, done: c.done && { ...c.done, head: "Kru " + c.done.head } })),
    briefPaths: Object.fromEntries(visits.filter((b) => b.kind === "mock" && b.status === "confirmed").map((b) => [b.id, "/hiring/brief/sample-token"])),
    // One upcoming mock clashes with its head's Wise class, so the clash notice shows as it does in production.
    visitClashes: { candidateIds: clash ? [clash.candidateId] : [], bookingIds: clash ? [clash.id] : [], stale: false }, outbox, inviteOutbox: outbox, audit,
    funnelEvents: w.audit.filter((a) => s.FUNNEL_AUDIT_ACTIONS.includes(a.action) && +a.createdAt >= start).map((a) => ({ candidateId: a.candidateId, action: a.action, at: a.createdAt })),
    tutors: config.interviewers.map((h) => ({ canonicalKey: h.canonicalKey, name: "Kru " + h.canonicalKey, email: h.email, lineReady: true })),
    google: { connected: true, email: "fixture@example.test", lastError: null, callCalendar: "readable" },
  });
}

// Tags each component (a function, memo or forwardRef; never a data object) of the Hiring source files with its file, so the page can tell which files it really draws (U4).
const drawnFilesPlugin = (root) => ({ name: "metrics-drawn-files", setup(bundler) {
  bundler.onLoad({ filter: /[\\/]src[\\/](components[\\/]hiring|app[\\/]\(app\)[\\/]hiring)[\\/].*\.tsx$/ }, ({ path: file }) => {
    const source = readFileSync(file, "utf8");
    const names = [...source.matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Z]\w*)|^(?:export\s+)?const\s+([A-Z]\w*)\s*=/gm)].map((m) => m[1] ?? m[2]);
    const tag = JSON.stringify(path.relative(root, file));
    return { contents: `${source}\n${names.map((name) => `try { if (typeof ${name} === "function" || ${name}?.$$typeof) ${name}.__metricsFile = ${tag}; } catch {}`).join("\n")}\n`, loader: "tsx" };
  });
} });

// #hex (3, 4, 6, 8 digits), rgb(), rgba(), hsl(), hsla(), oklch(). A relative colour (`oklch(from var(--x) …)`) is made from a
// token and does not count. Tailwind arbitrary classes (bg-[#123456], text-[rgb(…)]) are caught by the same literals.
const COLOUR = /(?<!href=["'{`]{1,2})#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:rgba?|hsla?|oklch)\((?!\s*from\b)/g;
const PALETTE = /(?:\/\*|\/\/)\s*chart-palette\b[\s\S]*?(?:\/\*|\/\/)\s*end chart-palette\b|\bCHART_PALETTE\b[^=\n]*=[\s\S]*?;\s*\n/;
/** Raw and chart-palette colour literals in one source file. CSS counts declaration values only, so `#fade` as an id never counts. */
export function countColours(text, css) {
  const block = text.match(PALETTE);
  const rest = block ? text.slice(0, block.index) + text.slice(block.index + block[0].length) : text;
  let code = rest.replace(/\/\*[\s\S]*?\*\//g, "");
  code = css ? code.replace(/[^{};]*\{/g, "{") : code.replace(/^\s*\/\/.*$/gm, "");
  return { raw: (code.match(COLOUR) ?? []).length, chartPalette: block ? (block[0].match(COLOUR) ?? []).length : 0 };
}
/** Every Hiring source file with its colour counts. */
function colourCounts(root) {
  const counts = {};
  for (const dir of ["src/components/hiring", "src/app/(app)/hiring"])
    for (const name of readdirSync(path.join(root, dir), { recursive: true }))
      if (/\.(tsx|module\.css)$/.test(name) && !name.includes("__tests__")) {
        const file = path.join(dir, name);
        counts[file] = countColours(readFileSync(path.join(root, file), "utf8"), file.endsWith(".css"));
      }
  return counts;
}
/** The colours of the files a surface draws, plus the CSS modules those files import, without the shell. */
function surfaceColours(drawn, imports, counts, extra = []) {
  const files = new Set([...drawn, ...extra]);
  for (const file of [...files]) for (const dep of imports[file] ?? []) if (dep.endsWith(".module.css")) files.add(dep);
  const perFile = {};
  let raw = 0, chartPalette = 0;
  for (const file of [...files].filter((f) => counts[f] && !SHELL.includes(f)).sort()) {
    raw += counts[file].raw;
    chartPalette += counts[file].chartPalette;
    if (counts[file].raw || counts[file].chartPalette) perFile[file] = counts[file];
  }
  return { raw, chartPalette, files: [...files].filter((f) => !SHELL.includes(f)).sort(), perFile };
}

// In-page measuring, run with page.evaluate. Shown = drawn, not in a closed <details> (its summary counts), not screen-reader
// only (the sr-only pattern: an absolute 1x1 px box that clips its content, or a zero clip). Words and the text dump come from
// the same text nodes, so they always agree.
function collect({ scope, first, exclude }) {
  const left = (el) => !(exclude && el.closest(exclude));
  const roots = scope ? [...document.querySelectorAll(scope)] : [document.getElementById("root")];
  const all = roots.flatMap((r) => [r, ...r.querySelectorAll("*")]).filter(left);
  const sr = new Map();
  const srOnly = (el) => {
    if (!el || el === document.body) return false;
    if (sr.has(el)) return sr.get(el);
    const s = getComputedStyle(el);
    let hidden = false;
    if (s.position === "absolute" || s.position === "fixed") {
      const r = el.getBoundingClientRect();
      hidden = (r.width <= 1 && r.height <= 1 && (s.overflowX !== "visible" || s.overflowY !== "visible"))
        || /^rect\(0px,? 0px,? 0px,? 0px\)$/.test(s.clip) || s.clipPath === "inset(50%)";
    }
    hidden ||= srOnly(el.parentElement);
    sr.set(el, hidden);
    return hidden;
  };
  const seen = new Map();
  const shown = (el) => {
    if (seen.has(el)) return seen.get(el);
    let ok = el.checkVisibility({ visibilityProperty: true }) && !srOnly(el);
    for (let d = el.closest("details:not([open])"); ok && d; d = d.parentElement?.closest("details:not([open])"))
      if (!d.querySelector(":scope > summary")?.contains(el)) ok = false;
    seen.set(el, ok);
    return ok;
  };
  const shownEls = all.filter(shown);
  const clips = new Map();
  // The part of the element's box that its scrolling or clipping ancestors leave in view.
  const clipOf = (el) => {
    if (!el || el === document.documentElement) return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    if (clips.has(el)) return clips.get(el);
    const parent = clipOf(el.parentElement);
    const style = getComputedStyle(el);
    let box = parent;
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      const r = el.getBoundingClientRect();
      box = { left: Math.max(parent.left, r.left), top: Math.max(parent.top, r.top), right: Math.min(parent.right, r.right), bottom: Math.min(parent.bottom, r.bottom) };
    }
    clips.set(el, box);
    return box;
  };
  // True when the nearest box that clips sideways scrolls: content past its edge is reachable (counted as a scroll box).
  // A nearer box with overflow hidden or clip cuts the content off for good.
  const scrollsX = new Map();
  const inScrollX = (el) => {
    if (!el || el === document.documentElement) return false;
    if (scrollsX.has(el)) return scrollsX.get(el);
    const overflow = getComputedStyle(el).overflowX;
    const value = overflow === "visible" ? inScrollX(el.parentElement) : /(auto|scroll)/.test(overflow) && el.scrollWidth > el.clientWidth + 1;
    scrollsX.set(el, value);
    return value;
  };
  const words = (s) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const texts = [];
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const value = node.nodeValue.replace(/\s+/g, " ").trim(), parent = node.parentElement;
      if (!value || !parent || /^(SCRIPT|STYLE|TITLE)$/.test(parent.tagName) || !left(parent) || !shown(parent)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      const clip = clipOf(parent);
      const onScreen = r.right > clip.left && r.left < clip.right && r.bottom > clip.top && r.top < clip.bottom;
      const svg = parent instanceof SVGElement;
      const m = svg && parent.getScreenCTM?.();
      const px = Math.round(parseFloat(getComputedStyle(parent).fontSize) * (m ? Math.hypot(m.c, m.d) : 1) * 2) / 2;
      texts.push({ value, px, svg, onScreen, el: parent, top: r.top, left: r.left, right: r.right, lines: [...range.getClientRects()] });
    }
  }
  // The text dump: text nodes in document order, one line per drawn line.
  let dump = "";
  texts.forEach((t, i) => {
    const prev = texts[i - 1];
    dump += (prev ? (Math.abs(t.top - prev.top) < 3 && t.left >= prev.right - 1 ? " " : "\n") : "") + t.value;
  });
  const fontSizes = {};
  for (const t of texts) fontSizes[t.px] = (fontSizes[t.px] ?? 0) + 1;
  const sample = (el) => (el.getAttribute("aria-label") || el.innerText || el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50);
  const box = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; };
  const interactive = shownEls.filter((el) => el.matches("button,a[href],summary,input:not([type=hidden]),select,textarea,[role=button],[tabindex='0']"));
  const small = [];
  for (const el of interactive) {
    const face = el.matches("input[type=radio],input[type=checkbox]") ? el.closest("label") ?? el : el;
    const { w, h } = box(face);
    if (w && h && (w < 43.99 || h < 43.99)) small.push({ label: sample(face), ...box(face) });
  }
  const clipped = [], nested = [], wide = [], pastRight = [];
  for (const el of shownEls) {
    if (!(el instanceof HTMLElement)) continue;
    const style = getComputedStyle(el);
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
    if (own && (style.textOverflow === "ellipsis" || style.overflowX !== "visible" || style.overflowY !== "visible" || style.webkitLineClamp !== "none")
      && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) && !/(auto|scroll)/.test(style.overflowX + style.overflowY)) clipped.push({ text: sample(el), ...box(el) });
    const scrollsY = /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
    if (scrollsY && el.clientHeight < 320 && el.clientHeight > 0) nested.push({ text: sample(el).slice(0, 30), ...box(el) });
    if (/(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) wide.push({ text: sample(el).slice(0, 30), px: el.scrollWidth - el.clientWidth });
    // Laid out past the right edge of the screen and cut off by a box that does not scroll: no way to see it.
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.right > innerWidth + 1 && !inScrollX(el.parentElement)) pastRight.push({ text: sample(el).slice(0, 30), px: Math.ceil(r.right - innerWidth) });
  }
  // Text can spill out of its own box and past the edge too.
  for (const t of texts) if (t.right > innerWidth + 1 && !inScrollX(t.el)) pastRight.push({ text: t.value.slice(0, 30), px: Math.ceil(t.right - innerWidth) });
  const clippedRightPx = Math.max(0, ...pastRight.map((x) => x.px));
  const doc = document.documentElement;
  let hiddenMounted = 0;
  for (const el of roots.flatMap((r) => [...r.querySelectorAll("[hidden]")])) if (!el.parentElement?.closest("[hidden]")) hiddenMounted += el.querySelectorAll("*").length + 1;
  const panes = all.filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.clientHeight >= innerHeight * 0.5);
  // The source file that drew each shown element: its nearest tagged component (tags from drawnFilesPlugin, on the fibers).
  const files = new Set(), owner = new Map();
  const ownerOf = (fiber) => {
    if (!fiber) return null;
    if (owner.has(fiber)) return owner.get(fiber);
    const file = fiber.type?.__metricsFile ?? fiber.elementType?.__metricsFile ?? ownerOf(fiber.return);
    owner.set(fiber, file);
    return file;
  };
  for (const el of shownEls) {
    const file = ownerOf(el[Object.keys(el).find((k) => k.startsWith("__reactFiber$"))]);
    if (file) files.add(file);
  }
  const result = {
    domNodes: all.length, buttons: all.filter((el) => el.matches("button,[role=button]")).length, inputs: all.filter((el) => el.matches("input,select,textarea")).length,
    tableRows: all.filter((el) => el.tagName === "TR").length, svgNodes: all.filter((el) => el instanceof SVGElement).length, hiddenMountedNodes: hiddenMounted,
    pageHeightPx: Math.max(doc.scrollHeight, ...panes.map((el) => el.scrollHeight)),
    wordsFirstScreen: texts.filter((t) => t.onScreen).reduce((n, t) => n + words(t.value), 0), wordsPage: texts.reduce((n, t) => n + words(t.value), 0),
    fontSizes, distinctFontSizes: Object.keys(fontSizes).length,
    minFontPx: texts.length ? Math.min(...texts.map((t) => t.px)) : null,
    minFontPxExcludingChartTicks: texts.some((t) => !t.svg) ? Math.min(...texts.filter((t) => !t.svg).map((t) => t.px)) : null,
    targetsUnder44: { count: small.length, samples: small.slice(0, 10) },
    horizontalOverflowPx: Math.max(doc.scrollWidth - doc.clientWidth, ...wide.map((x) => x.px), clippedRightPx, 0),
    horizontalOverflow: { document: doc.scrollWidth - doc.clientWidth, scrollBoxes: wide.slice(0, 10), clippedPastRightEdgePx: clippedRightPx,
      clippedPastRightEdge: pastRight.sort((a, b) => b.px - a.px).slice(0, 10) },
    clippedText: { count: clipped.length, samples: clipped.slice(0, 10) },
    nestedScrollBoxesUnder320: { count: nested.length, samples: nested.slice(0, 10) },
    drawnFiles: [...files].sort(), text: dump,
  };
  if (first) {
    // Surface E: rows used, the height of the chrome above the content, and labels that touch.
    const items = interactive.concat(shownEls.filter((el) => el.matches("[aria-current=page]")));
    // The drawn text of each item, not its box: a label that spills out of a narrow box still touches its neighbour.
    const rects = items.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect(), own = el.getBoundingClientRect();
      return text.width ? text : own;
    });
    const overlaps = [];
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b, j) => {
      const other = items[i + 1 + j];
      const dx = Math.max(a.left, b.left) - Math.min(a.right, b.right), dy = Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
      if (dx < 4 && dy < 4 && !items[i].contains(other) && !other.contains(items[i])) overlaps.push([sample(items[i]), sample(other), Math.round(Math.max(dx, dy))]);
    }));
    // Visual rows: every drawn text line and control box, merged where they share height on the screen.
    const bands = [...texts.flatMap((t) => t.lines), ...items.map((el) => el.getBoundingClientRect())].filter((r) => r.height > 0)
      .map((r) => [r.top, r.bottom]).sort((a, b) => a[0] - b[0]);
    let rows = 0, bottom = -Infinity;
    for (const [top, end] of bands) {
      if (top >= bottom - 1) { rows++; bottom = end; } else bottom = Math.max(bottom, end);
    }
    const outer = roots.map((r) => r.getBoundingClientRect());
    Object.assign(result, { heightPx: Math.round(outer.reduce((h, r) => h + r.height, 0)), rowsUsed: rows, chromeHeightPx: Math.round(Math.max(0, ...outer.map((r) => r.bottom))),
      labelOverlaps: { count: overlaps.length, samples: overlaps.slice(0, 10), rule: "two labels closer than 4 px (or overlapping)" } });
  }
  return result;
}

// Installed before the page scripts: ready time, layout shift, long tasks, event timing, timers, and no posts unless allowed.
function probes({ ready, now }) {
  // A fixed date for the text dumps. Only Date is fixed: timers and performance.now run normally.
  const fixed = Date.parse(now);
  const RealDate = Date;
  window.Date = new Proxy(RealDate, {
    construct: (target, args) => new target(...(args.length ? args : [fixed])),
    apply: () => new RealDate(fixed).toString(),
    get: (target, key) => (key === "now" ? () => fixed : Reflect.get(target, key)),
  });
  window.__m = { ready: null, cls: 0, longtasks: [], events: [], intervals: [], allowPost: false };
  const pattern = new RegExp(ready.text);
  const check = () => {
    if (window.__m.ready === null && [...document.querySelectorAll(ready.selector)].some((el) => el.checkVisibility() && pattern.test(el.textContent.trim())))
      window.__m.ready = performance.now();
  };
  // Checked once per frame, so the probe itself adds no work to each React commit.
  const frame = () => { check(); if (window.__m.ready === null) requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__m.longtasks.push(e.duration); }).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__m.events.push({ name: e.name, duration: e.duration }); }).observe({ type: "event", durationThreshold: 16, buffered: true });
  const every = window.setInterval;
  window.setInterval = (fn, ms, ...rest) => { window.__m.intervals.push({ fn, ms }); return every(fn, ms, ...rest); };
  const send = window.fetch;
  window.fetch = (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "GET" && !window.__m.allowPost) return Promise.reject(new Error("Metrics mode sends no writes."));
    return send(input, init);
  };
}

const settle = async (page, ms = 600) => {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
};
const spread = (xs) => {
  const s = xs.filter((x) => x !== null).sort((a, b) => a - b);
  return s.length ? { median: Math.round(s[Math.floor(s.length / 2)]), min: Math.round(s[0]), max: Math.round(s.at(-1)) } : { median: null, min: null, max: null };
};

// The first drawn element that matches, found in the page in one call (a list can hold thousands of buttons).
async function visible(page, selector, text, exact = false) {
  const index = await page.evaluate(({ selector, text, exact }) => [...document.querySelectorAll(selector)]
    .findIndex((el) => el.checkVisibility() && el.getBoundingClientRect().width > 0 && !el.disabled
      && (!text || (exact ? new RegExp(text).test(el.textContent.trim()) : el.textContent.includes(text)))), { selector, text, exact });
  return index < 0 ? null : page.locator(selector).nth(index);
}

// The P5 actions. Each returns a control to act on, or a reason it does not exist here. Only tabs, filters, search, hover
// and opening a person: nothing that posts (fetch also refuses anything but GET here).
async function findAction(page, kind, surface, content) {
  if (kind === "tabChange" || kind === "tabChangeToOverview") {
    if (surface.startsWith("A") || surface.startsWith("F")) {
      const target = kind === "tabChange" ? NEIGHBOUR[surface] : "Overview";
      const direct = await visible(page, `nav[aria-label="Hiring steps"] button, nav[aria-label="Hiring tools"] :is(a, button)`, target);
      if (direct) return { el: direct, label: target };
      const menu = await visible(page, "summary", "hiring menu");
      if (!menu) return { reason: `No ${target} tab on screen.` };
      return { el: page.locator(`details[open] :is(button, a)`).filter({ hasText: target }).first(), before: () => menu.click(), label: `${target} (from the phone menu)` };
    }
    const tab = await visible(page, `${content} :is([role=tab], button[aria-pressed=false], [role=radio]):not(nav *)`);
    return tab ? { el: tab, label: (await tab.innerText()).slice(0, 40) } : { reason: "No tab, chip or mode button on this surface." };
  }
  if (kind === "keystroke") {
    const box = await visible(page, `${content} :is(input[type=search], [role=searchbox], input[type=text], input:not([type]))`);
    return box ? { el: box, label: (await box.getAttribute("aria-label")) ?? (await box.getAttribute("placeholder")) ?? "text box" } : { reason: "No filter or search box." };
  }
  if (kind === "chartHover") {
    // A live mark: one with a hover handler, a click handler or a tooltip, and the element the pointer really lands on.
    const mark = await page.evaluate((content) => {
      const props = (el) => el[Object.keys(el).find((k) => k.startsWith("__reactProps$"))] ?? {};
      const live = (el) => { const p = props(el); return p.onMouseEnter || p.onPointerEnter || p.onMouseMove || p.onPointerMove ? 2 : p.onClick || el.querySelector(":scope > title") || el.title ? 1 : 0; };
      const marks = [...document.querySelectorAll(`${content} :is(svg :is(circle, rect, path), [role=group][aria-label*=' by ']:not([aria-label^='Filter']) button, [role=img] button, button[aria-label^='Inspect '])`)]
        .filter((el) => el.checkVisibility() && live(el)).sort((a, b) => live(b) - live(a));
      for (const el of marks) {
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (r.width >= 3 && r.height >= 3 && el.contains(document.elementFromPoint(x, y)))
          return { x, y, label: `${el.tagName.toLowerCase()} ${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40)}`.trim() };
      }
      return null;
    }, content);
    return mark ? { point: mark, label: `hover ${mark.label}` } : { reason: "No live chart mark on this surface." };
  }
  // Open one person. On the funnel, a person opens from their card's Log call button (the call form for that person).
  if (surface.startsWith("B")) {
    const call = await visible(page, `${content} li button`, "^Log call$", true);
    return call ? { el: call, label: "Log call on the first card (opens that person's form)" } : { reason: "No candidate card." };
  }
  // Every fixture name starts "Sample ", so a control named for a person is the way to open them.
  const row = await visible(page, `${content} [data-candidate]`) ?? await visible(page, `${content} :is(button, [role=button], summary, a[href^='#'])`, "^Sample ", true)
    ?? await visible(page, `${content} :is(button[aria-label^='Review '], button[aria-label^='Open '])`);
  return row ? { el: row, label: (await row.innerText()).split("\n")[0].slice(0, 40) } : { reason: "No candidate row to open." };
}

/** Waits until the panel's one-candidate read has landed (no "Loading score details…" left in it). */
const loaded = (page, scope) => page.waitForFunction((scope) => ![...document.querySelectorAll(`${scope} [role=status]`)]
  .some((el) => el.textContent.includes("Loading score details")), scope, { timeout: 30000, polling: 50 }).catch(() => {});

/** Text of three open-candidate panels on this surface, written to <out>/detail/. Picks people by which assessments they have. */
async function dumpPanels(page, { origin, surface, out, payload, settle }) {
  mkdirSync(path.join(out, "detail"), { recursive: true });
  const people = payload.candidates.slice().sort((a, b) => a.id.localeCompare(b.id));
  const write = (name, text) => writeFileSync(path.join(out, "detail", `${surface}-${name}.txt`), text + "\n");
  if (surface === "A-overview") {
    const picks = [people.find((c) => c.profileAssessment && c.preScreenAssessment), people.find((c) => c.profileAssessment && !c.preScreen),
      people.find((c) => !c.profileAssessment)].filter(Boolean);
    for (const [i, c] of picks.entries()) {
      await page.goto(`${origin}/hiring?view=overview&candidate=${c.id}`);
      const panel = "[data-candidate-page][aria-label^='Candidate ']:not([aria-label='Candidate record'])";
      await page.waitForSelector(panel, { timeout: 30000 }).catch(() => {});
      await loaded(page, panel);
      await settle(page);
      write(`record-${i + 1}`, (await page.evaluate(collect, { scope: panel })).text);
    }
  } else {
    await page.goto(`${origin}/hiring?view=prescreen`);
    await page.getByRole("button", { name: /^All$/ }).click({ timeout: 10000 }).catch(() => {});
    await settle(page);
    const ids = await page.$$eval("button[data-review-id]", (buttons) => buttons.slice(0, 3).map((b) => b.getAttribute("data-review-id")));
    for (const [i, id] of ids.entries()) {
      await page.click(`button[data-review-id="${id}"]`, { timeout: 10000 }).catch(() => {});
      await page.waitForSelector("dialog[open] #prescreen-name", { timeout: 30000 }).catch(() => {});
      await loaded(page, "dialog[open]");
      await settle(page);
      write(`review-${i + 1}`, (await page.evaluate(collect, { scope: "dialog[open]" })).text);
      await page.keyboard.press("Escape");
      await settle(page, 300);
    }
  }
}

/** Run every surface at every viewport. Writes <out>/metrics.json, shots/, text/, summary.md. */
export async function runMetrics({ root, out, chrome }) {
  const started = Date.now();
  process.env.TZ = "Asia/Bangkok";
  mkdirSync(path.join(out, "shots"), { recursive: true });
  mkdirSync(path.join(out, "text"), { recursive: true });
  const data = await serverData(root);
  if (data.unknown.length) process.stderr.write(`Fixture: queries with no rows: ${[...new Set(data.unknown)].join("; ")}\n`);
  const plugin = stubPlugin(STUBS);
  const fixturePath = path.join(root, "scripts/dev/hiring-metrics-fixture.mjs");
  const bundles = {};
  for (const [name, page] of Object.entries(PAGES)) {
    const result = await build({ stdin: { contents: ENTRY(path.join(root, page), fixturePath), resolveDir: root, sourcefile: `metrics-${name}.tsx`, loader: "tsx" },
      bundle: true, write: false, outdir: "out", platform: "browser", format: "esm", target: "es2022", jsx: "automatic", minify: true, tsconfig: path.join(root, "tsconfig.json"),
      absWorkingDir: root, metafile: true, define: { "process.env.NODE_ENV": JSON.stringify("production") }, logLevel: "error",
      logOverride: { "module-level-directive": "silent" }, plugins: [plugin, drawnFilesPlugin(root)] });
    const js = result.outputFiles.find((f) => f.path.endsWith(".js")).text;
    const css = result.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
    const imports = Object.fromEntries(Object.entries(result.metafile.inputs).map(([file, input]) => [file, input.imports.map((i) => i.path)]));
    bundles[name] = { js, css, bytes: Buffer.byteLength(js), imports };
  }
  const from = path.join(root, "src/app/globals.css");
  const globalCss = (await postcss([tailwind({ base: root })]).process(readFileSync(from, "utf8"), { from })).css;
  const counts = colourCounts(root);
  const shell = Object.fromEntries(SHELL.map((f) => [f, counts[f]]));
  // The fixture the pages read in place of their server reads; the dashboard reads /api/hiring over HTTP below.
  const fixture = JSON.stringify({ config: data.config, funnel: data.funnel, ats: data.ats, atsByCandidate: data.atsByCandidate, paperRows: data.paperRows, paperChecks: data.paperChecks })
    .replaceAll("</", "<\\/");
  const payload = JSON.stringify(data.payload);
  const capacity = JSON.stringify(capacityPayload());
  const html = (name) => `<!doctype html><html lang="en" class="h-full"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hiring metrics (synthetic)</title>
<style>${globalCss}${bundles[name].css}html{--font-inter:Inter,system-ui;--font-cormorant:"Cormorant Garamond";--font-sarabun:Sarabun;--font-instrument-serif:Georgia}</style></head>
<body class="h-full flex flex-col overflow-hidden"><div id="root" class="h-full flex flex-col overflow-hidden"><div data-app-nav aria-hidden="true" style="height:56px;flex:none;border-bottom:1px solid var(--border)"></div>
<main id="main" class="flex-1 flex flex-col overflow-hidden px-4 lg:px-6 py-3"></main></div>
<script type="application/json" id="fixture">${fixture}</script><script type="module" src="/bundle/${name}.js"></script></body></html>`;
  // The synthetic server, on 127.0.0.1 only. The two POSTs it answers are made-up replies for the P6 action measure; no real
  // endpoint is ever called.
  const POSTS = { "/api/hiring": JSON.stringify({ revision: data.payload.revision }), "/api/hiring/current-funnel": JSON.stringify({ receipt: null }) };
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    const send = (type, body) => { response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }); response.end(body); };
    if (request.method === "POST" && POSTS[url.pathname]) { request.resume(); request.on("end", () => send("application/json", POSTS[url.pathname])); return; }
    if (request.method !== "GET") { response.writeHead(405); response.end(); return; }
    if (url.pathname.startsWith("/bundle/")) return send("text/javascript", bundles[path.basename(url.pathname, ".js")].js);
    if (url.pathname === "/api/hiring" && url.searchParams.get("capacity") === "1") return send("application/json", capacity);
    if (url.pathname === "/api/hiring" && url.searchParams.get("record") === "1")
      return send("application/json", JSON.stringify({ candidate: data.records.find((c) => c.id === url.searchParams.get("candidateId")) ?? null }));
    // The extracted résumé text of one person, and the name search: the shapes of the real GET branches.
    if (url.pathname === "/api/hiring" && url.searchParams.has("candidateId"))
      return send("application/json", JSON.stringify({ id: url.searchParams.get("candidateId"), profileText: "Sample extracted resume text. ".repeat(80) }));
    if (url.pathname === "/api/hiring" && url.searchParams.has("candidateSearch")) {
      const query = url.searchParams.get("candidateSearch").toLowerCase();
      return send("application/json", JSON.stringify({ candidates: data.payload.candidates.filter((c) => c.name.toLowerCase().includes(query) || c.email.includes(query))
        .slice(0, 25).map(({ id, name, email, visitSubject }) => ({ id, name, email, visitSubject })) }));
    }
    if (url.pathname === "/api/hiring") return send("application/json", payload);
    // The real GET shapes the report with funnelView, as here.
    if (url.pathname === "/api/hiring/current-funnel") return send("application/json", JSON.stringify(data.funnelView));
    if (url.pathname === "/api/hiring/ats-outcomes") return send("application/json", JSON.stringify(data.ats));
    if (url.pathname.startsWith("/api/")) { response.writeHead(404); response.end("{}"); return; }
    const page = url.pathname === "/hiring/current-funnel" ? "funnel" : url.pathname === "/hiring/paper-results" ? "paper" : url.pathname === "/hiring/ats-outcomes" ? "ats" : "dashboard";
    send("text/html", html(page));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const AXE = readFileSync(path.join(root, "node_modules/axe-core/axe.min.js"), "utf8");
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const records = [];
  const only = process.env.ONLY_SURFACE;
  try {
    for (const [width, height] of VIEWPORTS) {
      for (const [surface, route, bundle, ready] of SURFACES) {
        if ((only && !surface.startsWith(only)) || (process.env.ONLY_WIDTH && String(width) !== process.env.ONLY_WIDTH)) continue;
        process.stderr.write(`metrics ${surface} ${width}\n`);
        const content = CONTENT[bundle];
        const context = await browser.newContext({ viewport: { width, height }, locale: "en-GB", timezoneId: "Asia/Bangkok", reducedMotion: "reduce" });
        await context.route("**/*", (r) => {
          const request = r.request();
          const ours = request.url().startsWith(origin);
          return ours && (request.method() === "GET" || (request.method() === "POST" && POSTS[new URL(request.url()).pathname])) ? r.continue() : r.abort();
        });
        await context.addInitScript(probes, { ready, now: METRICS_NOW });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("dialog", (d) => d.dismiss());
        // Decoded bytes of every fetch, counted in Node from the response bodies.
        const fetches = [], bodies = [];
        page.on("response", (r) => {
          if (!["fetch", "xhr"].includes(r.request().resourceType())) return;
          const entry = { method: r.request().method(), path: new URL(r.url()).pathname + new URL(r.url()).search, status: r.status(), bytes: 0 };
          fetches.push(entry);
          bodies.push(r.body().then((body) => { entry.bytes = body.length; }, () => {}));
        });
        const since = async (mark) => {
          await Promise.all(bodies);
          const list = fetches.slice(mark);
          return { bytes: list.filter((f) => f.method === "GET").reduce((n, f) => n + f.bytes, 0), requests: list.map((f) => `${f.method} ${f.path} ${f.bytes}`) };
        };
        const waitReady = () => page.waitForFunction(() => window.__m.ready !== null, null, { timeout: 30000, polling: 50 }).catch(() => {});
        const open = async (at = route) => {
          await page.goto(origin + at);
          if (at === route) await waitReady();
          await settle(page);
        };
        let last = Date.now();
        const phase = (name) => { if (process.env.METRICS_TRACE) process.stderr.write(`  ${name} ${Date.now() - last} ms\n`); last = Date.now(); };
        await open();
        phase("load");
        // The Overview table draws its rows as the reader scrolls near the end. The text dump holds every row, so it comes
        // from a load scrolled until no row is left to draw (then back to the top); the other measures use a fresh load.
        let fullText = null;
        if (await page.$("[data-more-rows]")) {
          await page.evaluate(async () => {
            for (let i = 0, more; i < 500 && (more = document.querySelector("[data-more-rows]")); i++) {
              more.scrollIntoView({ block: "end" });
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            for (const el of document.querySelectorAll("#root, #root *")) if (el.scrollTop) el.scrollTop = 0;
            window.scrollTo(0, 0);
          });
          await settle(page);
          fullText = (await page.evaluate(collect, { scope: null })).text;
          await open();
        }
        // Open-candidate panels, once at 1440: the Overview record and the pre-screen review sheet of three people each, after
        // their reads land. A before/after diff of these shows that a smaller list payload left the panels' facts the same.
        // On its own page, so its reads stay out of this surface's byte counts.
        if (width === 1440 && (surface === "A-overview" || surface === "F-prescreen")) {
          const side = await context.newPage();
          await dumpPanels(side, { origin, surface, out, payload: data.payload, settle });
          await side.close();
        }
        const { text, drawnFiles, ...measured } = await page.evaluate(collect, { scope: null });
        const record = { surface, viewport: `${width}x${height}`, url: route, ...measured };
        record.rawColours = surfaceColours(drawnFiles, bundles[bundle].imports, counts, bundle === "dashboard" ? [] : [PAGES[bundle]]);
        phase("collect");
        const stem = `${surface}-${width}`;
        // Surface E: the report navigation and the Hiring header on each host page, without the page's own section links.
        const navScope = bundle === "dashboard" ? "[data-view] > header, [data-workspace] > header" : "nav[aria-label='Hiring reports'], main section > div > header";
        if (surface === "A-overview" || bundle !== "dashboard") {
          const { text: navText, drawnFiles: navFiles, ...nav } = await page.evaluate(collect, { scope: navScope, first: true, exclude: "a[href^='#'], nav[aria-label='ATS report sections']" });
          records.push({ surface: `E-report-nav@${surface}`, viewport: `${width}x${height}`, url: route, scope: navScope, ...nav,
            rawColours: surfaceColours(navFiles, bundles[bundle].imports, counts), scriptBytes: null, dataBytes: null });
          writeFileSync(path.join(out, "text", `E-report-nav@${surface}-${width}.txt`), navText + "\n");
        }
        writeFileSync(path.join(out, "text", `${stem}.txt`), (fullText ?? text) + "\n");
        await page.screenshot({ path: path.join(out, "shots", `${stem}.png`), animations: "disabled" });
        phase("shot");
        // Axe on the whole document, as the rubric counts it (serious and critical by rule).
        await page.evaluate(AXE);
        const axe = await page.evaluate(async () => {
          const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"], resultTypes: ["violations"] });
          const counts = {};
          for (const v of r.violations) counts[v.impact] = (counts[v.impact] ?? 0) + v.nodes.length;
          return { counts, seriousOrCritical: r.violations.filter((v) => ["serious", "critical"].includes(v.impact)).map((v) => `${v.id} (${v.nodes.length})`),
            contrast: r.violations.find((v) => v.id === "color-contrast")?.nodes.length ?? 0 };
        });
        record.axe = { counts: axe.counts, seriousOrCriticalRules: axe.seriousOrCritical };
        record.contrastFailures = axe.contrast;
        phase("axe");
        // The funnel page's second chart mode: its own shot and axe count, then back to Sankey.
        if (bundle === "funnel") {
          const toggle = page.getByRole("button", { name: "Funnel", exact: true });
          if (await toggle.count()) {
            await toggle.first().click();
            await settle(page, 300);
            await page.screenshot({ path: path.join(out, "shots", `${stem}-funnelmode.png`), animations: "disabled" });
            record.funnelMode = await page.evaluate(async () => {
              const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"], resultTypes: ["violations"] });
              return { seriousOrCritical: r.violations.filter((v) => ["serious", "critical"].includes(v.impact)).map((v) => `${v.id} (${v.nodes.length})`),
                contrast: r.violations.find((v) => v.id === "color-contrast")?.nodes.length ?? 0, domNodes: document.querySelectorAll("*").length };
            });
          }
        }
        // METRICS_QUICK=1: shots, text and axe only (a look pass), without the timing and refresh measures.
        if (process.env.METRICS_QUICK) {
          record.nodesBySection = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("main section, main nav, main header, [data-workspace] > *")]
            .map((el, i) => [`${i}:${el.tagName}#${el.id || el.getAttribute("aria-label") || el.className.toString().slice(0, 20)}`, el.querySelectorAll("*").length])));
          record.smallText = await page.evaluate(() => [...document.querySelectorAll("#root *")].filter((el) => el.checkVisibility() && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
            && parseFloat(getComputedStyle(el).fontSize) < 11).slice(0, 12).map((el) => `${el.tagName}.${el.className.toString().slice(0, 30)} ${el.textContent.trim().slice(0, 30)}`));
        }
        if (process.env.METRICS_QUICK) { record.cls = await page.evaluate(() => Math.round(window.__m.cls * 1000) / 1000); records.push(record); await context.close(); continue; }
        record.cls = await page.evaluate(() => Math.round(window.__m.cls * 1000) / 1000);
        record.scriptBytes = { bundleBytesNotForScore: bundles[bundle].bytes, note: "One esbuild bundle with no route splitting. P3 comes from the real build (routes.json)." };
        const loaded = await since(0);
        const props = await page.evaluate(() => window.__propsBytes ?? 0);
        record.dataBytes = bundle === "dashboard"
          ? { fetchedBytes: loaded.bytes, requests: loaded.requests, note: "Decoded JSON fetched on load. The payload is synthetic at production size; A's P1 comes from routes.json." }
          : { fetchedBytes: loaded.bytes, propsBytesNotForScore: props, note: "Server page: its data is in the HTML document, which only the real build has. P1 comes from routes.json." };
        // P6, action: one staff action that posts (the synthetic server answers it), then the bytes of the GETs that follow.
        await open();
        let post = null;
        if (bundle === "dashboard") {
          const button = await visible(page, `${content} button`, DASHBOARD_POSTS.source, true);
          if (button) post = { label: (await button.innerText()).trim(), run: () => button.click({ timeout: 5000 }) };
        } else if (bundle === "funnel") {
          const call = await visible(page, `${content} li button`, "^Log call$", true);
          if (call) post = { label: "Log call, then Save call (follow-up note)", run: async () => {
            await call.click({ timeout: 5000 });
            await page.getByRole("button", { name: "Save call" }).click({ timeout: 5000 });
          } };
        }
        let mark = fetches.length;
        if (post) {
          await page.evaluate(() => { window.__m.allowPost = true; });
          const posted = page.waitForResponse((r) => r.request().method() === "POST", { timeout: 10000 }).catch(() => null);
          await post.run().catch(() => {});
          await posted;
          await settle(page, 800);
          await page.evaluate(() => { window.__m.allowPost = false; });
        }
        const afterAction = post ? { action: post.label, ...(await since(mark)) }
          : { action: null, bytes: null, reason: bundle === "dashboard" ? "No one-click staff action that posts on this tab in the fixture (it needs a person, a form or a file)."
            : "This page has no staff action that posts; its Refresh is a read, counted under the poll." };
        // P6, poll: each poll timer (>= 20 s) fired once by hand, waiting for its response; then the same with the tab hidden.
        await open();
        mark = fetches.length;
        const intervals = await page.evaluate(() => window.__m.intervals.filter((t) => t.ms >= 20000).map((t) => t.ms));
        const polled = page.waitForResponse((r) => r.request().resourceType() === "fetch", { timeout: 15000 }).catch(() => null);
        await page.evaluate(() => window.__m.intervals.filter((t) => t.ms >= 20000).forEach((t) => t.fn()));
        if (intervals.length) await polled;
        await settle(page, 400);
        const afterPoll = await since(mark);
        mark = fetches.length;
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
          Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
          window.__m.intervals.filter((t) => t.ms >= 20000).forEach((t) => t.fn());
        });
        await settle(page, 400);
        const hidden = await since(mark);
        record.refreshBytes = { afterAction, afterPoll: { pollIntervalsMs: intervals, ...(intervals.length ? afterPoll : { bytes: null, reason: "No poll timer." }) },
          pollsWhenHidden: intervals.length ? hidden.bytes > 0 : null, note: "Poll timers (>= 20 s) are fired once by hand; nothing waits the real interval." };
        phase("refresh");
        // Full content as a person who scrolls sees it: each scroll pane and the boxes around it grow to their content.
        // Other clipped boxes (collapsed panels, sr-only text) stay as they are.
        await open();
        await page.evaluate(() => {
          const grow = (el) => Object.assign(el.style, { height: "auto", maxHeight: "none", overflow: "visible" });
          const panes = [...document.querySelectorAll("#root *")].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1);
          for (const pane of panes) for (let el = pane; el && el !== document.body; el = el.parentElement) grow(el);
          for (const el of [document.documentElement, document.body]) Object.assign(el.style, { height: "auto", overflow: "visible" });
        });
        // Chrome repeats tiles in a capture taller than about 16,000 px, so the shot stops there (pageHeightPx has the full height).
        const tall = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.screenshot({ path: path.join(out, "shots", `${stem}-full.png`), fullPage: true, clip: { x: 0, y: 0, width, height: Math.min(tall, 16000) }, animations: "disabled" });
        phase("full shot");
        // P2: navigation start to the useful content, 5 warm loads of the surface's own URL.
        const readies = [];
        for (let i = 0; i < 5; i++) {
          await page.goto(origin + route);
          await waitReady();
          readies.push(await page.evaluate(() => window.__m.ready));
        }
        record.readyMs = { ...spread(readies), samples: readies.map((x) => (x === null ? null : Math.round(x))), selector: ready.selector, text: ready.text };
        phase("ready");
        // P5: the longest task of each action alone, from a fresh load, under 4x CPU slow-down.
        record.longestTaskMs = {};
        const cdp = await context.newCDPSession(page);
        for (const kind of ["keystroke", "chartHover", "openCandidate", "tabChange", ...(surface === "A-overview" ? ["tabChangeToOverview"] : [])]) {
          await open(kind === "tabChangeToOverview" ? "/hiring?view=capacity" : route);
          const act = await findAction(page, kind, surface, content);
          if (act.reason) { record.longestTaskMs[kind] = { ms: null, reason: act.reason }; continue; }
          if (act.before) { await act.before(); await page.waitForTimeout(300); }
          await page.evaluate(() => { window.__m.longtasks.length = 0; window.__m.events.length = 0; });
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
          try {
            if (kind === "keystroke") { await act.el.click({ timeout: 5000 }); await page.evaluate(() => { window.__m.longtasks.length = 0; window.__m.events.length = 0; }); await page.keyboard.press("a"); }
            else if (kind === "chartHover") await page.mouse.move(act.point.x, act.point.y, { steps: 2 });
            else await act.el.click({ timeout: 20000 });
            await page.waitForTimeout(2500);
          } catch (error) {
            record.longestTaskMs[kind] = { ms: null, reason: `Action failed: ${String(error.message).split("\n")[0]}` };
            continue;
          } finally {
            await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
          }
          const { longtasks, events } = await page.evaluate(() => ({ longtasks: window.__m.longtasks.slice(), events: window.__m.events.slice() }));
          const longest = longtasks.length ? Math.max(...longtasks) : null;
          const event = events.length ? Math.max(...events.map((e) => e.duration)) : null;
          record.longestTaskMs[kind] = { ms: Math.round(longest ?? event ?? 0), source: longest !== null ? "longtask" : event !== null ? "event-timing (no task over 50 ms)" : "none (no task over 50 ms, no event over 16 ms)",
            longtaskMs: longest && Math.round(longest), eventMs: event && Math.round(event), action: act.label };
        }
        phase("P5");
        // U6 at 1440 and 390: the load with a 2 s slow API (is a loading state or skeleton drawn, and the layout shift through
        // the load), then a failed API (500: is there an error with a retry control).
        if (width !== 320) record.states = await loadStates(page, { origin, route, bundle, waitReady });
        phase("U6");
        record.pageErrors = errors;
        records.push(record);
        await context.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  const bytes = (v) => Buffer.byteLength(JSON.stringify(v) ?? "");
  const share = (entries, total) => Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, { bytes: n, percent: Math.round((1000 * n) / total) / 10 }]));
  const candidateFields = {};
  for (const c of data.payload.candidates) for (const [k, v] of Object.entries(c)) candidateFields[k] = (candidateFields[k] ?? 0) + bytes(v) + k.length + 4;
  const meta = { generatedFor: "PROMPT.md hiring hill climb", clock: METRICS_NOW, fixture: data.counts, unansweredQueries: [...new Set(data.unknown)], seconds: Math.round((Date.now() - started) / 1000),
    shellRawColours: { ...Object.values(shell).reduce((a, c) => ({ raw: a.raw + c.raw, chartPalette: a.chartPalette + c.chartPalette }), { raw: 0, chartPalette: 0 }), perFile: shell,
      note: "The shared shell stylesheets, counted once here and in no surface." },
    // Diagnostic only: where the bytes of the synthetic GET /api/hiring go, to compare with production.
    payloadByteShareNotForScore: { totalBytes: Buffer.byteLength(payload), topLevel: share(Object.entries(data.payload).map(([k, v]) => [k, bytes(v)]), Buffer.byteLength(payload)),
      candidateFields: share(Object.entries(candidateFields), bytes(data.payload.candidates)) } };
  writeFileSync(path.join(out, "metrics.json"), JSON.stringify({ meta, records }, null, 2));
  writeFileSync(path.join(out, "summary.md"), summary(meta, records));
  process.stdout.write(`Metrics: ${records.length} records in ${path.join(out, "metrics.json")} (${meta.seconds} s). Fixture ${JSON.stringify(data.counts)}\n`);
}

/** U6: what a slow and a failed data read show. B, C and D get their data in the server HTML, so only their polls can fail here. */
async function loadStates(page, { origin, route, bundle, waitReady }) {
  const look = () => page.evaluate(() => {
    const on = (el) => el.checkVisibility() && el.getBoundingClientRect().height > 0;
    const status = [...document.querySelectorAll("[role=status], [aria-busy=true]")].filter(on);
    const loading = status.find((el) => el.textContent.trim()) ?? [...document.querySelectorAll("#root p, #root span")].find((el) => on(el) && /^Loading\b/.test(el.textContent.trim()));
    // A skeleton: a loading region drawn with at least two empty blocks in the shape of the content.
    const skeleton = status.some((el) => [...el.querySelectorAll("[aria-hidden=true]")].filter((b) => on(b) && !b.textContent.trim() && b.getBoundingClientRect().width > 40).length >= 2);
    const alert = [...document.querySelectorAll("[role=alert]")].find((el) => on(el) && el.textContent.trim());
    const retry = [...document.querySelectorAll("#root button")].find((el) => on(el) && /^(Try again|Retry|Reload|Refresh)/i.test(el.textContent.trim()));
    return { loadingText: loading?.textContent.trim().slice(0, 80) ?? null, skeleton, errorText: alert?.textContent.trim().slice(0, 120) ?? null, retry: retry?.textContent.trim() ?? null };
  });
  const api = /\/api\/hiring(\/current-funnel|\/ats-outcomes)?(\?|$)/;
  if (bundle !== "dashboard") {
    const reason = "Server page: in production its data arrive in the HTML and the first paint is Next's streamed Suspense fallback. This synthetic bundle renders after its server reads, so a slow or failed load cannot be shown here. Real-build CLS is in routes.json.";
    let failedPoll = { errorShown: null, retryShown: null, reason: "This page does not poll." };
    if (bundle !== "paper") {
      await page.goto(origin + route);
      await waitReady();
      await settle(page);
      await page.route(api, (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Synthetic failure." }) }));
      await page.evaluate(() => window.__m.intervals.filter((t) => t.ms >= 20000).forEach((t) => t.fn()));
      await page.waitForTimeout(2000);
      const seen = await look();
      await page.unroute(api);
      failedPoll = { errorShown: seen.errorText, retryShown: seen.retry, note: "A poll answered 500 once." };
    }
    return { slowLoad: { loadingShown: null, skeleton: null, cls: null, reason }, failedLoad: { errorShown: null, retryShown: null, reason }, failedPoll };
  }
  await page.route(api, async (r) => { await new Promise((resolve) => setTimeout(resolve, 2000)); await r.continue().catch(() => {}); });
  await page.goto(origin + route);
  await page.waitForTimeout(1000);
  const slow = await look();
  await waitReady();
  await settle(page);
  const cls = await page.evaluate(() => Math.round(window.__m.cls * 1000) / 1000);
  await page.unroute(api);
  await page.route(api, (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Synthetic failure." }) }));
  await page.goto(origin + route);
  await page.waitForFunction(() => [...document.querySelectorAll("[role=alert]")].some((el) => el.checkVisibility() && el.textContent.trim()), null, { timeout: 8000 }).catch(() => {});
  const failed = await look();
  await page.unroute(api);
  return { slowLoad: { loadingShown: slow.loadingText, skeleton: slow.skeleton, cls, note: "Every /api/hiring read waits 2 s; seen 1 s after navigation." },
    failedLoad: { errorShown: failed.errorText, retryShown: failed.retry, note: "Every /api/hiring read answers 500." } };
}

function summary(meta, records) {
  const kb = (n) => (n === null || n === undefined ? "–" : Math.round(n / 1024));
  const short = { keystroke: "key", chartHover: "hover", openCandidate: "open", tabChange: "tab", tabChangeToOverview: "to Overview" };
  const p5 = (r) => (r.longestTaskMs ? Object.entries(r.longestTaskMs).map(([k, v]) => `${short[k]} ${v.ms ?? "–"}`).join(" · ") : "–");
  const yes = (v) => (v === null || v === undefined ? "–" : v ? "yes" : "no");
  const rows = records.map((r) => [r.surface, r.viewport, r.wordsFirstScreen, r.wordsPage, r.minFontPx, r.minFontPxExcludingChartTicks, r.distinctFontSizes,
    r.clippedText.count, r.nestedScrollBoxesUnder320.count, r.rawColours?.raw ?? "–", r.rawColours?.chartPalette ?? "–", r.horizontalOverflowPx,
    r.targetsUnder44.count, r.rowsUsed ?? "–", r.chromeHeightPx ?? "–", r.labelOverlaps?.count ?? "–", r.cls ?? "–",
    r.states ? `${yes(r.states.slowLoad.loadingShown)} / ${yes(r.states.slowLoad.skeleton)} / ${r.states.slowLoad.cls ?? "–"}` : "–",
    r.states ? `${yes(r.states.failedLoad.errorShown)} / ${yes(r.states.failedLoad.retryShown)}` : "–",
    r.axe ? (r.axe.counts.serious ?? 0) + (r.axe.counts.critical ?? 0) : "–", r.contrastFailures ?? "–",
    r.surface.startsWith("F") ? kb(r.dataBytes?.fetchedBytes) : r.dataBytes ? "routes.json" : "–", r.domNodes, r.hiddenMountedNodes,
    r.readyMs ? `${r.readyMs.median ?? "–"} (${r.readyMs.min ?? "–"}–${r.readyMs.max ?? "–"})` : "–", p5(r),
    r.refreshBytes ? `${kb(r.refreshBytes.afterAction.bytes)} / ${kb(r.refreshBytes.afterPoll.bytes)} / ${r.refreshBytes.pollsWhenHidden ?? "–"}` : "–"]);
  const head = ["Surface", "Viewport", "U2 words first screen", "U2 words page", "U3 min px", "U3 min px (no chart text)", "U3 sizes", "U3 cut text", "U3 scroll boxes <320",
    "U4 raw colours", "U4 chart palette", "U5 sideways px", "U5 targets <44", "E rows", "E chrome px", "E labels <4 px apart", "U6 CLS (load)",
    "U6 slow API: loading / skeleton / CLS", "U6 failed API: error / retry", "U7 axe serious+critical", "U7 contrast",
    "P1 data KB (F only)", "P4 DOM nodes", "P4 hidden mounted", "P2 ready ms median (min–max)", "P5 longest ms per action", "P6 action KB / poll KB / polls hidden"];
  return `# Hiring metrics\n\nRaw numbers, no scores. Clock ${meta.clock}. Fixture: ${JSON.stringify(meta.fixture)}. ` +
    `Synthetic GET /api/hiring: ${kb(meta.payloadByteShareNotForScore.totalBytes)} KB.\n\n` +
    `- P1 for A to D and P3 for every route come from the real build (.hillclimb harness routes.json), not from here: this is one esbuild bundle with no route splitting, ` +
    `and B to D send their data in the HTML document. P1 here is only for the F tabs (the synthetic /api/hiring JSON at production size).\n` +
    `- P2 here is the synthetic bundle in Chrome; the real-build P2 is in routes.json. P5 = longest task of each action alone (key = one filter keystroke, hover = a live chart mark, ` +
    `open = open one person, tab = change to the neighbour tab, to Overview = from Capacity to Overview), 4x CPU slow-down.\n` +
    `- A: the candidate table is windowed (50 rows, more on scroll), so A's U2 words page, U3 cut text and U5 targets <44 count only the drawn rows: ` +
    `that is not a gain. A's text dump is taken with every row drawn.\n` +
    `- P6: KB of the GETs after one staff action that posts (the synthetic server answers it) / KB after firing each poll timer once / whether a poll still fetches with the tab hidden.\n` +
    `- U4: raw colour literals in the files the surface draws, without the shared shell; shell (dashboard.module.css + pipeline-nav.module.css): ` +
    `${meta.shellRawColours.raw} raw, ${meta.shellRawColours.chartPalette} in a chart palette.\n` +
    `- U6: B, C and D are server pages; only their polls can fail here (see metrics.json). E rows = visual rows of the header and navigation; E chrome px = px from the top of the screen to the end of that block.\n\n` +
    `| ${head.join(" | ")} |\n|${head.map(() => "---").join("|")}|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;
}
