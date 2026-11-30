import { chromium, type Page } from "playwright-core";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import JSZip from "jszip";
import {
  parseSeekFolderCounts,
  type Application,
} from "../src/lib/hiring/model";
import { BackfillFatal, type BackfillRead } from "../src/lib/hiring/backfill";
import type { ResumeFile } from "../src/lib/hiring/resume-files";
import { readWorkRights, redactProfile, removeWorkRights, seekPhone } from "../src/lib/hiring/seek-text";

const ID_CONTROL = 'input[id^="checkbox-"], button[id$="-move-to"]';

export { redactProfile };
async function documentText(data: Buffer) {
  if (data.length > 15 * 1024 * 1024)
    throw new Error("Resume exceeds the 15 MB import limit.");
  if (data.subarray(0, 5).toString() === "%PDF-") {
    const task = getDocument({
      data: new Uint8Array(data),
      useSystemFonts: false,
    });
    const pdf = await task.promise;
    try {
      if (pdf.numPages > 30)
        throw new Error("Resume exceeds the 30-page import limit.");
      const parts: string[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const content = await (await pdf.getPage(i)).getTextContent();
        parts.push(
          content.items
            .map((item) => ("str" in item ? item.str : ""))
            .join(" "),
        );
      }
      return parts.join("\n").slice(0, 120000);
    } finally {
      await task.destroy();
    }
  }
  if (data.subarray(0, 2).toString() === "PK") {
    const zip = await JSZip.loadAsync(data);
    const entry = zip.file("word/document.xml");
    if (!entry) throw new Error("Unsupported resume document.");
    const xml = await entry.async("string");
    if (xml.length > 2000000) throw new Error("Resume text is too large.");
    return xml
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .slice(0, 120000);
  }
  throw new Error("The resume is not a supported PDF or Word document.");
}

export async function connectSeek(profilePath: string, jobId: string) {
  await mkdir(profilePath, { recursive: true, mode: 0o700 });
  const browser = await chromium.launchPersistentContext(profilePath, {
    channel: "chrome",
    headless: false,
    acceptDownloads: false,
  });
  try {
    const page = browser.pages()[0] ?? (await browser.newPage());
    await page.goto(`https://th.employer.seek.com/candidates/?jobid=${jobId}`);
    console.log(
      "Sign in to SEEK in this browser. The connection will close after the candidate list is available.",
    );
    await page
      .getByTestId("job-application-card")
      .first()
      .waitFor({ state: "visible", timeout: 300000 });
  } finally {
    await browser.close();
  }
}

/**
 * `resumeFailed`: a résumé control was there but the download failed. `resumeUnusable`: the file can never be read (not PDF or
 * Word, encrypted, too long). `resumeLocked`: SEEK shows the résumé but asks for a paid upgrade to download it.
 */
type ApplicationRead = {
  application: Application;
  resumeFile: ResumeFile | null;
  resumeFailed: boolean;
  resumeUnusable: boolean;
  resumeLocked: boolean;
};

/**
 * `forBackfill` skips two checks the backfill does not use: the status line on the card and the Emails tab. The worker's
 * own read keeps both.
 */
async function readApplication(
  page: Page,
  card: ReturnType<Page["getByTestId"]>,
  jobId: string,
  forBackfill = false,
): Promise<ApplicationRead> {
  const move = card.locator(
    'button[aria-label^="Move "][aria-haspopup="true"]',
  );
  const id = (await card.locator(ID_CONTROL).first().getAttribute("id"))
    ?.replace(/^checkbox-/, "")
    .replace(/-move-to$/, "");
  const label = await move.getAttribute("aria-label");
  const name = label?.match(
    /^Move (.+) (?:to a status|from (?:Inbox|Prescreen|Shortlist|Interview|Offer|Accept|Not Suitable))$/,
  )?.[1];
  if (!id || !name)
    throw new Error("SEEK candidate selectors changed; import stopped.");
  const summary = await card.innerText();
  const status = [
    "Inbox",
    "Prescreen",
    "Shortlist",
    "Interview",
    "Offer",
    "Accept",
    "Not Suitable",
  ].find((s) =>
    summary
      .split("\n")
      .map((t) => t.trim())
      .includes(s),
  );
  if (!status && !forBackfill) throw new Error("SEEK candidate status could not be verified.");
  await card.getByText(name, { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Candidate details" });
  await dialog.waitFor({ state: "visible" });
  let resumeText = "";
  let resumeFile: ResumeFile | null = null;
  let resumeFailed = false;
  let resumeUnusable = false;
  let resumeLocked = false;
  try {
    await dialog.getByRole("tab", { name: /^Profile(?:\s+Profile)*$/ }).click();
    const profile = dialog.getByRole("tabpanel", { name: "Profile" });
    await profile
      .getByRole("heading", { name: "Application questions", exact: true })
      .waitFor({ state: "visible" });
    const emailLink = dialog.locator('a[href^="mailto:"]');
    const emailHref =
      (await emailLink.count()) === 1
        ? await emailLink.getAttribute("href")
        : null;
    const email = emailHref
      ? decodeURIComponent(emailHref.slice(7)).trim().toLowerCase()
      : null;
    const phone = await dialogPhone(dialog);
    for (let i = 0; i < 20; i++) {
      const more = profile.getByRole("button", { name: "More", exact: true });
      if ((await more.count()) === 0) break;
      await more.first().click();
    }
    const full = await profile.innerText();
    const educationStart = full.indexOf("Career history");
    const workRightsAnswer = readWorkRights(full);
    const cleaned = removeWorkRights(
      (educationStart >= 0 ? full.slice(educationStart) : full).replace(
        /Employment status[\s\S]*?(?=Application questions|$)/i,
        "",
      ),
    )
      .replace(/Expected monthly salary\s*\n[^\n]*/i, "");
    const resume = dialog.getByRole("button", { name: "Resumé", exact: true });
    const resumeTab = dialog.getByRole("tab", { name: "Resumé" });
    if ((await resume.count()) || (await resumeTab.count())) {
      const dir = await mkdtemp(path.join(os.tmpdir(), "bgs-hiring-"));
      try {
        let downloadButton = resume;
        if (await resumeTab.count()) {
          await resumeTab.click();
          downloadButton = dialog.getByRole("button", {
            name: "Download document",
            exact: true,
          });
          // Some job ads put the download behind a paid SEEK upgrade. The file is then out of reach, which is not a failure.
          const upgrade = dialog.getByRole("button", { name: "Upgrade to download", exact: true });
          await downloadButton.or(upgrade).first().waitFor({ state: "visible", timeout: 10000 });
          resumeLocked = await upgrade.first().isVisible();
        }
        if (!resumeLocked) {
          await downloadButton.waitFor({ state: "visible", timeout: 10000 });
          const downloadPromise = page.waitForEvent("download", {
            timeout: 20000,
          });
          // If the click fails first, nothing awaits this yet, and its timeout would end the worker process.
          downloadPromise.catch(() => {});
          await downloadButton.click();
          const download = await downloadPromise;
          const file = path.join(dir, "resume");
          await download.saveAs(file);
          const bytes = await readFile(file);
          // Playwright keeps its own copy in a temp folder until the browser closes.
          await download.delete().catch(() => {});
          try {
            resumeText = redactProfile(await documentText(bytes), name);
            // Only a file that passed the extractor's limits is kept. The model reads the redacted text, never the file.
            resumeFile = { bytes, name: download.suggestedFilename() };
          } catch {
            // A file that is read but cannot be used will not be usable on a later run either.
            resumeUnusable = true;
          }
        }
      } catch {
        resumeText = "";
        resumeFailed = true;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    const emailsTab = dialog.getByRole("tab", {
      name: /^Emails(?: \(\d+\))?$/,
    });
    if (!forBackfill && (await emailsTab.count()) !== 1)
      throw new Error("SEEK email history could not be verified.");
    const emailsText = forBackfill ? "" : await emailsTab.innerText();
    const previouslyContacted =
      Number(emailsText.match(/\((\d+)\)/)?.[1] ?? 0) > 0;
    if (new URL(page.url()).searchParams.get("jobid") !== jobId)
      throw new Error("SEEK changed to another job during import.");
    return {
      application: {
        applicationId: id,
        name,
        email,
        profileText: redactProfile(cleaned, name),
        resumeText,
        previouslyContacted,
        sourceStatus: status ?? "",
        workRightsAnswer,
        jobId,
        phone,
      },
      resumeFile,
      resumeFailed,
      resumeUnusable,
      resumeLocked,
    };
  } finally {
    await dialog
      .getByRole("button", { name: "Close modal", exact: true })
      .click();
    await dialog.waitFor({ state: "hidden" });
  }
}

/** The number SEEK shows beside the email. Two links, or none, is no number: the page is not what this reads. */
async function dialogPhone(dialog: ReturnType<Page["getByRole"]>) {
  const link = dialog.locator('a[href^="tel:"]');
  // The number is optional, so a page that changes under this read gives no number, never a failed import.
  try {
    return (await link.count()) === 1 ? seekPhone(await link.getAttribute("href", { timeout: 5000 })) : null;
  } catch {
    return null;
  }
}

/**
 * Opens one known candidate's detail panel only to read the phone number and the email beside it, then closes it. It
 * downloads nothing and clicks no Move, status or message control. Short waits: this read is optional.
 */
async function readPhone(page: Page, card: ReturnType<Page["getByTestId"]>) {
  const read = await readContact(page, card);
  return read?.email && read.phone ? { phone: read.phone, email: read.email } : null;
}

/** The name on the card, and the email and phone in its detail panel (either can be missing). The panel stays open. */
async function readContact(page: Page, card: ReturnType<Page["getByTestId"]>) {
  const label = await card.locator('button[aria-label^="Move "][aria-haspopup="true"]').getAttribute("aria-label", { timeout: 10000 });
  const name = label?.match(
    /^Move (.+) (?:to a status|from (?:Inbox|Prescreen|Shortlist|Interview|Offer|Accept|Not Suitable))$/,
  )?.[1];
  if (!name) return null;
  await card.getByText(name, { exact: true }).click({ timeout: 10000 });
  const dialog = page.getByRole("dialog", { name: "Candidate details" });
  await dialog.waitFor({ state: "visible", timeout: 10000 });
  const emailLink = dialog.locator('a[href^="mailto:"]');
  // The phone link is in the same block as the email link and loads with it.
  await emailLink.first().waitFor({ state: "visible", timeout: 10000 });
  const href = (await emailLink.count()) === 1 ? await emailLink.getAttribute("href") : null;
  const phone = await dialogPhone(dialog);
  return { name, phone, email: href ? decodeURIComponent(href.slice(7)).trim().toLowerCase() : null };
}

/**
 * Staff (office) roles: reads the Prescreen folder of one ad only (the boss's filtered people). It records every
 * application id it sees and opens the detail panel only for new ones, to read name, email and phone. It clicks nothing
 * that changes SEEK. It returns only after a complete read of the folder (walkSeek checks the count), so `seen` can mark
 * the people who left Prescreen.
 */
export async function importStaffPrescreen(profilePath: string, jobId: string, known: Set<string>) {
  const browser = await chromium.launchPersistentContext(profilePath, {
    channel: "chrome",
    headless: true,
    acceptDownloads: false,
    viewport: { width: 1440, height: 1000 },
  });
  const seen: string[] = [];
  const reads: { applicationId: string; name: string; email: string; phone: string | null }[] = [];
  let opened = 0;
  try {
    await walkSeek(browser, jobId, async ({ page, cards, index, id }) => {
      seen.push(id);
      if (known.has(id)) return;
      if (opened++) await new Promise((resolve) => setTimeout(resolve, SEEK_PAUSE_MS));
      const read = await readContact(page, cards.nth(index)).catch(() => null);
      if (!(await closeDetails(page))) throw new SeekPageError("A SEEK candidate panel did not close.");
      // A person with no email cannot be invited; the next cycle tries again.
      if (read?.email) reads.push({ applicationId: id, name: read.name, email: read.email, phone: read.phone });
    }, ["Prescreen"]);
    return { seen, reads };
  } finally {
    await browser.close();
  }
}

/** After a phone read, pass or fail. False means the panel is still open, so no more panels are opened this pass. */
async function closeDetails(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Candidate details" });
  try {
    if (!(await dialog.isVisible())) return true;
    await dialog.getByRole("button", { name: "Close modal", exact: true }).click({ timeout: 10000 });
    await dialog.waitFor({ state: "hidden", timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

/** Saves the text first, so a failed upload cannot lose the import. False means the file was not stored. */
export async function saveApplication(
  { application, resumeFile }: Pick<ApplicationRead, "application" | "resumeFile">,
  consume: (value: Application) => Promise<string>,
  keepFile: (candidateId: string, file: ResumeFile) => Promise<boolean>,
) {
  const candidateId = await consume(application);
  return !resumeFile || keepFile(candidateId, resumeFile);
}

/** Pause between candidates in a pass that opens many profiles. It is the worker's own 10-second watch step. */
export const SEEK_PAUSE_MS = 10000;
const SEEK_SIGNED_OUT = "SEEK is signed out. Run npm run hiring:worker -- --connect-seek, then start this again.";
/** An error whose text is fixed here, so it is safe to print. Playwright's own errors can quote page text such as a name. */
class SeekPageError extends Error {}
/** The folder count changed while the pass walked it. */
class SeekListChanged extends SeekPageError {}

/** Signed in means SEEK stayed on the employer candidates page. A sign-in redirect leaves it. */
export const seekSignedIn = (url: string) => {
  try {
    const { hostname, pathname } = new URL(url);
    return hostname === "th.employer.seek.com" && pathname.startsWith("/candidates");
  } catch {
    return false;
  }
};

/**
 * SEEK's "Hiring check-in" survey ("Were you able to fill this role using SEEK?") covers the candidate list and hides its
 * folder buttons. From this call on, it is closed with its X before each click or wait on the page; it is never
 * answered. Call it once per page. Waits on that page must not run side by side (no race of waits): two waits that see
 * the survey together can both start the close, and Playwright then never releases one of them.
 */
export async function closeSeekCheckIn(page: Page) {
  const survey = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Hiring check-in", exact: true }) });
  // Playwright does not catch a handler's error, so one would end the worker process. Caught here, a failed close only
  // leaves the survey open, and the step that waits for the page fails on its own timeout.
  await page.addLocatorHandler(survey, (dialog) =>
    dialog.getByRole("button", { name: "Close", exact: true }).click({ timeout: 5000 }).catch(() => {}),
  );
}

type SeekCard = { page: Page; cards: ReturnType<Page["getByTestId"]>; index: number; id: string; status: string };

/**
 * Opens each status folder and walks every page of cards. `visit` decides what to do with one card. `only` limits the
 * walk to those folders (the staff import reads Prescreen only); the tutor import passes nothing.
 */
async function walkSeek(
  browser: Awaited<ReturnType<typeof chromium.launchPersistentContext>>,
  jobId: string,
  visit: (card: SeekCard) => Promise<void>,
  only?: string[],
) {
  let scanned = 0;
  const page = browser.pages()[0] ?? (await browser.newPage());
  // Wait for SEEK controls below so a slow page asset cannot block a visible candidate list.
  await page.goto(`https://th.employer.seek.com/candidates/?jobid=${jobId}`, { waitUntil: "commit" });
  if (!seekSignedIn(page.url())) throw new SeekPageError(SEEK_SIGNED_OUT);
  await closeSeekCheckIn(page);
  const statusButtons = page.getByRole("button", {
    name: /^(Inbox|Prescreen|Shortlist|Interview|Offer|Accept|Not Suitable).*applications?$/i,
  });
  const compactFilter = page
    .getByText("Filter and search", { exact: true })
    .filter({ visible: true })
    .last();
  const notice = page.getByRole("heading", {
    name: "How to check references",
    exact: true,
  });
  const list = statusButtons.first().or(compactFilter);
  // Filters can hydrate after the first candidate card is visible. One wait for whichever shows first, not a race of
  // waits: see closeSeekCheckIn.
  try {
    await list.or(notice).filter({ visible: true }).first().waitFor({ state: "visible" });
  } catch (error) {
    if (!seekSignedIn(page.url())) throw new SeekPageError(SEEK_SIGNED_OUT);
    throw error;
  }
  if (await notice.isVisible()) {
    await page
      .getByRole("button", { name: "Close", exact: true })
      .last()
      .click();
    await list.filter({ visible: true }).first().waitFor({ state: "visible" });
  }
  let labels = await statusButtons.evaluateAll((elements) =>
    elements.map((el) => (el as HTMLElement).innerText),
  );
  if (!labels.length) {
    await compactFilter.click();
    const filter = page.getByRole("dialog", {
      name: "Filter applications by",
    });
    const region = filter.getByRole("region", {
      name: "Status",
      exact: true,
    });
    if (!(await region.isVisible()))
      await filter
        .getByRole("button", { name: "Status", exact: true })
        .click();
    labels = await region
      .getByRole("button")
      .evaluateAll((elements) =>
        elements.map((el) => (el as HTMLElement).innerText),
      );
    await filter.getByRole("button", { name: "Close", exact: true }).click();
  }
  const folders = parseSeekFolderCounts(labels);
  const allIds = new Set<string>();
  for (const { status, count } of folders) {
    if (!count || (only && !only.includes(status))) continue;
    const filter = status === "Not Suitable" ? "Rejected" : status;
    await page.goto(
      `https://th.employer.seek.com/candidates/?jobid=${jobId}&s=${encodeURIComponent(filter)}`,
      { waitUntil: "commit" },
    );
    await page
      .getByTestId("job-application-card")
      .filter({ visible: true })
      .locator(ID_CONTROL)
      .first()
      .waitFor({ state: "attached", timeout: 30000 });
    const seenPages = new Set<string>();
    let folderScanned = 0;
    for (let p = 0; p < 200; p++) {
      const cards = page
        .getByTestId("job-application-card")
        .filter({ visible: true });
      const ids = await cards.evaluateAll(
        (elements, selector) =>
          elements.map((card) =>
            (card.querySelector(selector)?.id ?? "")
              .replace(/^checkbox-/, "")
              .replace(/-move-to$/, ""),
          ),
        ID_CONTROL,
      );
      const pageKey = ids.join(",");
      if (!ids.length || ids.some((id) => !id))
        throw new SeekPageError(
          `SEEK ${status} page ${p + 1} has no visible applications.`,
        );
      if (seenPages.has(pageKey))
        throw new SeekPageError(
          `SEEK ${status} page ${p + 1} repeated the previous page.`,
        );
      if (ids.some((id) => allIds.has(id)))
        throw new SeekPageError(
          `SEEK ${status} page ${p + 1} repeated an application from an earlier page or folder.`,
        );
      seenPages.add(pageKey);
      folderScanned += ids.length;
      scanned += ids.length;
      for (let i = 0; i < ids.length; i++) {
        allIds.add(ids[i]);
        await visit({ page, cards, index: i, id: ids[i], status });
      }
      const next = page.getByRole("link", { name: "Next", exact: true });
      if (!(await next.count())) break;
      await next.click();
      await page.waitForFunction(
        ({ previous, selector }) => {
          const card = [
            ...document.querySelectorAll(
              '[data-testid="job-application-card"]',
            ),
          ].find(
            (card) =>
              card.getClientRects().length > 0 &&
              getComputedStyle(card).visibility !== "hidden",
          );
          const el = card?.querySelector(selector);
          return !!el && !el.id.includes(previous);
        },
        { previous: ids[0], selector: ID_CONTROL },
        { timeout: 30000 },
      );
      if (p === 199) throw new SeekPageError("SEEK page limit exceeded.");
    }
    if (folderScanned !== count)
      throw new SeekListChanged(
        `SEEK ${status} count changed during import. Retry before sending messages.`,
      );
  }
  return { scanned, folders };
}

export async function importSeek(
  profilePath: string,
  jobId: string,
  knownIds: Set<string>,
  consume: (value: Application) => Promise<string>,
  observe: (id: string, status: string, contacted: boolean) => Promise<void>,
  // Must not throw. It returns false when the file was not stored.
  keepFile: (candidateId: string, file: ResumeFile) => Promise<boolean>,
  // New imports this pass. Several jobs share one budget per cycle.
  max = 40,
  // Known candidates with no phone number yet. At most `max` panels are opened for them in one pass, with the watch
  // pause between two, so the worker reads SEEK no faster than before. `save` gets null when SEEK shows no number
  // or the panel could not be read; it is called for every panel that was tried.
  phones?: PhoneReads,
) {
  const browser = await chromium.launchPersistentContext(profilePath, {
    channel: "chrome",
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1440, height: 1000 },
  });
  let imported = 0,
    remaining = 0,
    resumeUploadsFailed = 0,
    resumeLocked = 0,
    phoneReads = 0;
  const onWebsite = new Map<string, number>();
  const count = (status: string) => onWebsite.set(status, (onWebsite.get(status) ?? 0) + 1);
  try {
    const { scanned, folders } = await walkSeek(browser, jobId, async ({ page, cards, index, id, status }) => {
      if (knownIds.has(id)) {
        count(status);
        const contacted =
          (await cards
            .nth(index)
            .getByRole("button", { name: /^Emails? \([1-9]\d*\)$/ })
            .count()) > 0;
        await observe(id, status, contacted);
        if (phones?.need.has(id) && phoneReads < phones.max) {
          if (phoneReads++) await new Promise((resolve) => setTimeout(resolve, SEEK_PAUSE_MS));
          if (!(await tryPhone(page, cards.nth(index), id, phones))) phoneReads = phones.max;
        }
      } else if (["Inbox", "Prescreen", "Shortlist"].includes(status)) {
        if (imported >= max) {
          remaining++;
          return;
        }
        const read = await readApplication(page, cards.nth(index), jobId);
        if (!(await saveApplication(read, consume, keepFile))) resumeUploadsFailed++;
        if (read.resumeLocked) resumeLocked++;
        knownIds.add(id);
        imported++;
        count(status);
      }
    });
    return {
      scanned,
      imported,
      remaining,
      folders: folders.map((f) => ({ ...f, imported: onWebsite.get(f.status) ?? 0 })),
      resumeUploadsFailed,
      resumeLocked,
    };
  } finally {
    await browser.close();
  }
}

/** Thrown from a visit to end the walk early and cleanly. */
class PassStopped extends Error {}

type PhoneReads = {
  need: Set<string>;
  max: number;
  save: (applicationId: string, read: { phone: string; email: string } | null) => Promise<void>;
};

/**
 * One phone read that cannot fail its pass: the number is a help for HR, not part of the import. False means the panel
 * will not close; it would take the next click, so the caller opens no more panels in this pass.
 */
async function tryPhone(page: Page, card: ReturnType<Page["getByTestId"]>, id: string, phones: PhoneReads) {
  phones.need.delete(id);
  const read = await readPhone(page, card).catch(() => null);
  const closed = await closeDetails(page);
  await phones.save(id, read).catch(() => {});
  return closed;
}

/**
 * Phone numbers only, for an ad the worker no longer imports from: HR still calls its candidates. It imports nobody and
 * reports no SEEK status. The page actions are the walk itself, a click on a candidate's name and Close. It ends as
 * soon as `max` panels were opened; `complete` is true only when it saw every card.
 */
export async function readSeekPhones(profilePath: string, jobId: string, phones: PhoneReads) {
  const browser = await chromium.launchPersistentContext(profilePath, {
    channel: "chrome",
    headless: true,
    acceptDownloads: false,
    viewport: { width: 1440, height: 1000 },
  });
  let reads = 0;
  try {
    await walkSeek(browser, jobId, async ({ page, cards, index, id }) => {
      // Nothing left to read ends the walk too: a walk over hundreds of cards would only delay scoring.
      if (reads >= phones.max || !phones.need.size) throw new PassStopped();
      if (!phones.need.has(id)) return;
      if (reads++) await new Promise((resolve) => setTimeout(resolve, SEEK_PAUSE_MS));
      if (!(await tryPhone(page, cards.nth(index), id, phones))) reads = phones.max;
    });
    return { complete: true };
  } catch (error) {
    if (error instanceof PassStopped) return { complete: false };
    throw error;
  } finally {
    await browser.close();
  }
}

/**
 * Read-only pass over every SEEK folder. For each card it asks `step` (see `createBackfillStep`) whether the profile still
 * needs reading. The page actions are: open the job and each status folder by address, read the filter labels, open one
 * candidate's detail panel by clicking the name, open its Profile tab, expand "More", open the Resumé tab and download the
 * file, close the panel, and click Next. It never clicks Move, the status controls, or the message controls, and it imports
 * nobody.
 *
 * Playwright errors can quote page text such as a candidate's name, so none is passed on: a failed page step becomes fixed
 * text plus the error name. A list that changed during the walk stops the pass with `stopped` false and an error.
 */
export async function backfillSeek(
  profilePath: string,
  jobId: string,
  step: (applicationId: string, read: () => Promise<BackfillRead>) => Promise<"read" | "skipped" | "failed" | "stop">,
) {
  const browser = await chromium.launchPersistentContext(profilePath, {
    channel: "chrome",
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1440, height: 1000 },
    // Ctrl-C must reach the script, which finishes the current candidate and prints the summary.
    handleSIGINT: false,
    handleSIGTERM: false,
  });
  const fixed = (error: unknown) => `SEEK page step failed: ${error instanceof Error ? error.name : "UnknownError"}`;
  // Errors from the step (a paused-automation message, a database error) are not page errors and pass through unchanged.
  let inStep = false;
  const signedOut = () => !seekSignedIn(browser.pages()[0]?.url() ?? "");
  try {
    await walkSeek(browser, jobId, async ({ page, cards, index, id }) => {
      inStep = true;
      const outcome = await step(id, async () => {
        try {
          const { application, resumeFile, resumeFailed, resumeUnusable, resumeLocked } = await readApplication(page, cards.nth(index), jobId, true);
          return {
            applicationId: application.applicationId,
            workRightsAnswer: application.workRightsAnswer,
            file: resumeFile,
            resumeFailed,
            resumeUnusable,
            resumeLocked,
          };
        } catch (error) {
          if (!seekSignedIn(page.url())) throw new BackfillFatal(SEEK_SIGNED_OUT);
          throw new Error(fixed(error));
        }
      });
      inStep = false;
      if (outcome === "stop") throw new PassStopped();
    });
    return { stopped: false };
  } catch (error) {
    if (error instanceof PassStopped) return { stopped: true };
    if (inStep || error instanceof BackfillFatal) throw error;
    if (signedOut()) throw new BackfillFatal(SEEK_SIGNED_OUT);
    if (error instanceof SeekListChanged) throw new BackfillFatal("The list changed during the run. Run it again.");
    throw error instanceof SeekPageError ? error : new Error(fixed(error));
  } finally {
    await browser.close();
  }
}
