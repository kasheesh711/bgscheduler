#!/usr/bin/env node
// Offline check of the Staff hiring tab and the staff interview booking page, with made-up people only
// (src/components/hiring/__tests__/staff-fixture.ts). No database, no sign-in, no Google. The page's POST is answered
// here with 503 and recorded, so nothing can be sent.
// Run (Node 24): node scripts/dev/verify-staff-hiring.mjs [screenshot-folder]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { chromium, webkit } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = process.argv[2];
const CHROME = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const NOW = "2026-12-03T02:30:00Z"; // FIXTURE_NOW
const ENTRY = `
import { createRoot } from "react-dom/client";
import { StaffHiring } from "@/components/hiring/staff-hiring";
import { BookingShell, CallBooking } from "@/components/hiring/booking";
import { staffFixture } from "@/components/hiring/__tests__/staff-fixture";
const state = new URLSearchParams(location.search).get("state");
const data = staffFixture();
if (state === "nofree") data.free = { ...data.free, total: 0, days: data.free.days.map((d) => ({ ...d, count: 0 })) };
if (state === "quiet") {
  data.writes = false;
  data.free = null;
  data.calendars[0] = { ...data.calendars[0], readable: false, reason: "notFound" };
  data.roles = data.roles.slice(0, 1).map((r) => ({ ...r, candidates: [] }));
}
const slots = ["2026-12-04", "2026-12-08", "2026-12-09", "2026-12-15", "2026-12-16"].flatMap((date) => ["03:00", "03:30", "07:00"].map((t) => (
  { date, start: date + "T" + t + ":00.000Z", end: new Date(Date.parse(date + "T" + t + ":00Z") + 1800000).toISOString() })));
const view = { kind: "staff", role: "People Development Specialist", mode: "meet", location: null, minutes: 30, enabled: true, slots, call: null, canMove: false, notice: null };
createRoot(document.getElementById("root")!).render(state === "booking"
  ? <BookingShell><CallBooking token="t" view={view} reload={async () => {}} /></BookingShell>
  : <StaffHiring initial={data} />);
`;
const stub = (bundler, module, name, contents) => {
  bundler.onResolve({ filter: module }, () => ({ path: name, namespace: "fixture" }));
  bundler.onLoad({ filter: new RegExp(`^${name}$`), namespace: "fixture" }, () => ({ contents, resolveDir: ROOT }));
};
const bundled = await build({
  stdin: { contents: ENTRY, resolveDir: ROOT, sourcefile: "staff-hiring.tsx", loader: "tsx" },
  bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", target: "es2022", jsx: "automatic", tsconfig: path.join(ROOT, "tsconfig.json"),
  define: { "process.env.NODE_ENV": JSON.stringify("production") }, logLevel: "error", logOverride: { "module-level-directive": "silent" },
  plugins: [{ name: "synthetic-framework", setup(bundler) {
    stub(bundler, /^next\/font\/google$/, "font", "export const Instrument_Serif = () => ({ variable: '' });");
    stub(bundler, /^next\/link$/, "link", "import { createElement } from 'react'; export default function Link({ href, ...rest }) { return createElement('a', { href: String(href), ...rest }); }");
  } }],
});
const script = bundled.outputFiles.find((f) => f.path.endsWith(".js")).text;
const moduleCss = bundled.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
const from = path.join(ROOT, "src/app/globals.css");
const globalCss = (await postcss([tailwind({ base: ROOT })]).process(readFileSync(from, "utf8"), { from })).css;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Staff hiring</title><style>${globalCss}${moduleCss}html{--font-inter:Inter,system-ui;--font-instrument-serif:Georgia}</style></head><body><div id="root"></div><script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`;

const posts = [];
const server = createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      posts.push(JSON.parse(body));
      response.writeHead(503, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "Offline check: nothing is sent." }));
    });
    return;
  }
  response.writeHead(url.pathname === "/" ? 200 : 404, { "Content-Type": "text/html" });
  response.end(url.pathname === "/" ? html : "");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/`;
if (OUT) mkdirSync(OUT, { recursive: true });
let failed = 0;
const check = async (title, run) => {
  try {
    await run();
    console.log(`ok    ${title}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${title}: ${String(error.message).split("\n")[0]}`);
  }
};
const open = async (browser, width, height, query = "") => {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("pageerror", (error) => { failed++; console.log(`FAIL  page error: ${error.message}`); });
  page.on("dialog", (dialog) => dialog.accept());
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(base + query);
  return page;
};
// Each shot: the first screen, the full page, and the words on it (for the word budget).
const shot = async (page, name) => {
  if (!OUT) return;
  await page.screenshot({ path: path.join(OUT, `${name}-first.png`), animations: "disabled" });
  await page.screenshot({ path: path.join(OUT, `${name}-full.png`), animations: "disabled", fullPage: true });
  const text = await page.locator("body").innerText();
  writeFileSync(path.join(OUT, `${name}.txt`), `${text.split(/\s+/).filter(Boolean).length} words\n\n${text}`);
};
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const chrome = await chromium.launch({ executablePath: CHROME });
const safari = await webkit.launch();
try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
    const page = await open(chrome, width, height);
    await page.getByRole("heading", { name: "Staff hiring" }).waitFor();
    await shot(page, `tab-${width}`);
    await check(`${width}: no sideways scroll of the page`, async () => assert.ok((await sideways(page)) <= 0, await page.evaluate(() =>
      [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 4).map((el) => `${el.tagName}.${String(el.className).slice(0, 40)} "${el.textContent.slice(0, 30)}"`).join(" | "))));
    await check(`${width}: screening criteria are closed, then open without a sideways scroll`, async () => {
      const parts = page.locator("details", { has: page.locator("summary", { hasText: "Screening criteria" }) });
      assert.equal(await parts.count(), 4);
      assert.equal(await page.getByText("Agrees with Kem's prescreen").first().isVisible(), false);
      for (const part of await parts.all()) await part.locator("summary").first().click();
      await page.getByText("Sourcing & pipeline").click();
      assert.equal(await page.getByText("37 of 37 passes right, 37 of 40 found").isVisible(), true);
      assert.equal(await parts.locator("summary", { hasText: "Draft" }).count(), 2);
      assert.ok((await sideways(page)) <= 0);
      await shot(page, `criteria-${width}`);
      for (const part of await parts.all()) await part.locator("summary").first().click();
    });
    if (width < 640) {
      await check(`${width}: every control a finger must hit is 44 px high or more`, async () => {
        for (const summary of await page.locator("details > summary").all()) if (await summary.isVisible()) await summary.click();
        await page.getByRole("region", { name: "To follow up" }).getByRole("button", { name: "Show all 16" }).click();
        // A pressed button changes its name, so the first match is always the next one to open.
        const closed = page.getByRole("button", { name: /^(Show \d+ p|Edit$)/ });
        while (await closed.count()) await closed.first().click();
        const small = await page.evaluate(() => [...document.querySelectorAll("#root button, #root a, #root select, #root summary, #root input:not([type=checkbox])")]
          .filter((el) => el.getClientRects().length && el.getBoundingClientRect().height < 43.5)
          .map((el) => `${el.tagName} "${(el.textContent || el.getAttribute("aria-label") || "").slice(0, 24)}" ${Math.round(el.getBoundingClientRect().height)}`));
        assert.deepEqual(small.slice(0, 8), []);
        assert.equal(await sideways(page), 0, "sideways scroll with every part open");
        await shot(page, `tab-${width}-all-open`);
      });
    }
    if (width === 1440) {
      await check("tracking: the campaign table counts each role", async () => {
        const row = page.getByRole("region", { name: "Campaigns" }).locator("li", { hasText: "Strategy & Operations" });
        assert.match((await row.innerText()).replace(/\s+/g, " "), /12 people.*Invited 10.*Booked 5.*Interviewed 2.*Passed 1/);
      });
      await check("tracking: free times against people still to book", async () =>
        assert.match((await page.getByRole("region", { name: "Campaigns" }).innerText()).replace(/\s+/g, " "), /58 free times.*16 still to book/));
      await check("tracking: tomorrow's interviews are in time order", async () => {
        const day = page.getByRole("region", { name: "Interviews" }).locator("section", { hasText: "Tomorrow" });
        assert.deepEqual(await day.locator("time").allInnerTexts(), ["10:00", "10:30", "13:00", "14:00", "15:00"]);
      });
      await check("tracking: three or more days without a booking", async () => {
        const list = page.getByRole("region", { name: "To follow up" });
        await list.getByRole("button", { name: /Late/ }).click();
        assert.equal(await list.locator("li").count(), 9);
        await page.getByLabel("Role", { exact: true }).selectOption({ label: "Strategy & Operations Excellence Executive" });
        assert.equal(await list.locator("li").count(), 3);
        await shot(page, "tab-1440-late-one-role");
        await page.getByLabel("Role", { exact: true }).selectOption({ label: "All roles" });
        await list.getByRole("button", { name: /Link ending/ }).click();
        assert.equal(await list.locator("li").count(), 3);
        await shot(page, "tab-1440-link-ends-soon");
        await list.getByRole("button", { name: /^All/ }).click();
      });
      await check("tracking: failed and unconfirmed sends are listed", async () =>
        assert.equal(await page.getByRole("region", { name: "Problems" }).locator("li").count(), 3));
      await check("the paused test role is apart from the real roles", async () => {
        assert.equal(await page.getByRole("region", { name: "Campaigns" }).locator("li", { hasText: "Test role" }).count(), 0);
        await page.getByRole("region", { name: "Campaigns" }).getByText("Not counted (paused): Test role, SEEK 99999999").waitFor();
        await page.getByText("Paused roles (1)").click();
        await shot(page, "tab-1440-paused-open");
        await page.getByRole("heading", { name: /Test role/ }).waitFor();
      });
      await check("actions still post", async () => {
        posts.length = 0;
        await page.getByRole("region", { name: "To follow up" }).getByRole("button", { name: "Send new link" }).first().click();
        await page.getByRole("alert").filter({ hasText: "Offline check" }).waitFor();
        await page.getByRole("region", { name: "Interviews" }).getByRole("button", { name: "Save result" }).click();
        await page.waitForFunction(() => true);
        const people = page.getByRole("region", { name: "Marketing Operation & Campaign Executive" });
        await people.getByRole("button", { name: "Send invite to all 3" }).click();
        await page.getByRole("region", { name: "Problems" }).getByRole("button", { name: "Retry" }).first().click();
        await people.getByRole("button", { name: "Show 10 people" }).click();
        // The stage filter of a role's people table.
        const rows = people.locator("tbody tr");
        assert.equal(await rows.count(), 10);
        await people.getByRole("group", { name: "Stage" }).getByRole("button", { name: /^New/ }).click();
        assert.equal(await rows.count(), 3);
        await people.getByRole("group", { name: "Stage" }).getByRole("button", { name: /^All/ }).click();
        await people.getByRole("button", { name: "Send invite", exact: true }).first().click();
        await people.getByRole("button", { name: "Ask to rebook" }).first().click();
        await people.getByRole("button", { name: "Cancel", exact: true }).first().click();
        await people.getByRole("button", { name: "Edit" }).click();
        await people.getByRole("button", { name: "Save role" }).click();
        await page.getByText("Add a candidate by hand").click();
        await page.getByLabel("Name").fill("Made Up");
        await page.getByLabel("Email").fill("made.up@example.com");
        await page.getByRole("button", { name: "Add candidate" }).click();
        await page.waitForTimeout(300);
        assert.deepEqual(posts.map((p) => p.action), ["newLink", "result", "inviteAll", "retry", "invite", "rebook", "cancel", "saveRole", "addCandidate"]);
      });
    }
    await page.close();
  }
  for (const state of ["quiet", "nofree"]) for (const [width, height] of [[1440, 900], [390, 844]]) {
    const page = await open(chrome, width, height, `?state=${state}`);
    await page.getByRole("heading", { name: "Staff hiring" }).waitFor();
    await shot(page, `${state}-${width}`);
    await page.close();
  }
  // The booking page: a tap on a later week must bring that week's days into view in the strip.
  for (const [name, browser] of [["chromium", chrome], ["webkit", safari]]) {
    for (const reduced of [false, true]) {
      const page = await open(browser, 390, 844, "?state=booking");
      if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
      const week = page.getByRole("button", { name: /^14 December to/ });
      await week.waitFor();
      await check(`booking ${name}${reduced ? " reduced motion" : ""}: the day strip follows the chosen week`, async () => {
        await week.click();
        await page.waitForTimeout(1500);
        const visible = await page.locator('[data-day="2026-12-15"]').evaluate((el) => {
          const strip = el.parentElement.getBoundingClientRect(), day = el.getBoundingClientRect();
          return day.left >= strip.left - 1 && day.right <= strip.right + 1;
        });
        assert.ok(visible, "15 December is not in view in the strip");
        assert.match(await page.locator("body").innerText(), /Tuesday(,)? 15 December/);
      });
      if (!reduced) await shot(page, `booking-${name}-390`);
      await page.close();
    }
  }
} finally {
  await chrome.close();
  await safari.close();
  server.close();
}
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("Staff hiring checks passed");
