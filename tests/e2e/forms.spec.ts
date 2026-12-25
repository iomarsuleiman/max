import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/** Calls a workspace operation the way the app does (local mode). */
async function op<T = any>(request: APIRequestContext, name: string, args: Record<string, unknown> = {}, kind: "query" | "mutation" = "mutation"): Promise<T> {
  const res = await request.post("/api/local/ops", { data: { op: name, kind, args } });
  const body = await res.json();
  if (body.error) throw new Error(`${name}: ${body.error.message}`);
  return body.result as T;
}

async function audit(page: Page, name: string) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity), null, { timeout: 5_000 });
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const problems = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} × ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(problems, `${name}\n${problems.join("\n")}`).toEqual([]);
}

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.describe("forms, quizzes and exams", () => {
  test("builds and publishes a form, answers it, and sees one response and one row", async ({ page }) => {
    const { pageId, databaseId } = await op(page.request, "forms.create", {
      title: "Lunch survey",
      questions: [
        { id: "who", type: "short_text", title: "Your name", required: true },
        { id: "food", type: "single_choice", title: "Favorite", options: [{ id: "p", label: "Pizza" }, { id: "s", label: "Sushi" }] },
      ],
    });
    await page.goto(`/p/${pageId}`);
    await expect(page.getByRole("radio", { name: "Questions" })).toBeVisible();
    // Edit a question in place and add one.
    const first = page.getByRole("textbox", { name: "Question" }).first();
    await first.fill("What's your name?");
    await page.getByRole("combobox", { name: "Add question" }).click();
    await page.getByRole("option", { name: "Paragraph" }).click();
    // New questions go right after the one being edited.
    await page.getByRole("region", { name: "Paragraph" }).getByRole("textbox", { name: "Question" }).fill("Anything else?");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 10_000 });
    await audit(page, "form builder");
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Accepting responses")).toBeVisible();
    const { form } = await op(page.request, "forms.get", { pageId }, "query");

    await page.goto(`/f/${form.publicToken}`);
    await expect(page.getByRole("heading", { name: "Lunch survey" })).toBeVisible();
    await audit(page, "respondent form");
    await page.getByRole("textbox", { name: "What's your name?" }).fill("Ada");
    await page.getByText("Sushi", { exact: true }).click();
    await page.getByRole("textbox", { name: "Anything else?" }).fill("More vegetarian options");
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Your response has been recorded.")).toBeVisible();

    await page.goto(`/p/${pageId}`);
    await page.getByRole("radio", { name: /^Responses/ }).click();
    await expect(page.getByRole("heading", { name: "1 response" })).toBeVisible();
    const rows = await op(page.request, "databases.query", { databaseId }, "query");
    expect(rows.total).toBe(1);
    expect(rows.records[0].title).toBe("Ada");
  });

  test("quiz: edits the key, scores on the server and shows the result", async ({ page }) => {
    const { id } = await op(page.request, "gallery.install", { key: "knowledge-quiz" });
    const quiz = (await op(page.request, "pages.children", { parentId: id }, "query")).pages[0];
    await page.goto(`/p/${quiz._id}`);
    await page.getByRole("textbox", { name: "Question" }).first().click();
    await expect(page.getByRole("region", { name: "Answer key" })).toBeVisible();
    await expect(page.getByText(/Quiz · 12 pts/)).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Accepting responses")).toBeVisible();
    const { form } = await op(page.request, "forms.get", { pageId: quiz._id }, "query");
    await page.goto(`/f/${form.publicToken}`);
    // Keys never reach the respondent's page.
    expect(await page.content()).not.toContain("answerKey");
    await page.getByText("Mercury", { exact: true }).click();
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByRole("region", { name: "Your result" })).toContainText("1 / 1");
    await audit(page, "quiz result");
  });

  test("exam: server timer survives reloads, autosaves, reviews and shows in the monitor", async ({ page }) => {
    const { pageId } = await op(page.request, "forms.create", {
      title: "Midterm",
      questions: [
        { id: "a", type: "single_choice", title: "2 + 2", required: true, options: [{ id: "x", label: "4" }, { id: "y", label: "5" }], answerKey: { correct: ["x"] } },
        { id: "b", type: "short_text", title: "Capital of France", answerKey: { accepted: ["Paris"] } },
      ],
      settings: {
        mode: "focus",
        access: "signed_in",
        quiz: { enabled: true, passPercent: 50, release: "manual", releaseAt: null, showScore: true, showCorrect: false, showExplanations: false, maxAttempts: 1, scoreSelection: "first", shuffleQuestions: false },
        exam: { enabled: true, durationMinutes: 30, minSubmitSeconds: null, graceSeconds: 30, cooldownMinutes: null, participants: "signed_in", approved: [], instructions: "Work alone.", consent: "I'll work alone.", requestFullscreen: false },
      },
    });
    const pub = await op(page.request, "forms.publish", { pageId });
    await page.goto(pub.link);
    await expect(page.getByRole("heading", { name: "Midterm" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start exam" })).toBeDisabled();
    await audit(page, "exam intro");
    await page.getByRole("checkbox", { name: "I'll work alone." }).check();
    await page.getByRole("button", { name: "Start exam" }).click();
    await page.getByRole("radio", { name: "4", exact: true }).check({ force: true });
    await expect(page.getByRole("status").filter({ hasText: /Saved/, hasNotText: /Unsaved/ })).toHaveCount(1, { timeout: 10_000 });
    const timer = await page.getByRole("timer").textContent();
    // Reloading resumes the same attempt and the same deadline.
    await page.reload();
    await expect(page.getByRole("radio", { name: "4", exact: true })).toBeChecked();
    const after = await page.getByRole("timer").textContent();
    expect(after?.slice(0, 2)).toBe(timer?.slice(0, 2));
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("textbox", { name: "Capital of France" }).fill("paris");
    await page.getByRole("button", { name: "Review and finish" }).click();
    await expect(page.getByRole("heading", { name: "Review before submitting" })).toBeVisible();
    await audit(page, "exam review");
    await page.getByRole("region", { name: /Review before submitting/ }).getByRole("button", { name: /Submit/ }).click();
    await expect(page.getByText("Your response has been recorded.")).toBeVisible();

    await page.goto(`/p/${pageId}`);
    await page.getByRole("radio", { name: "Monitor" }).click();
    await expect(page.getByText("Submitted", { exact: true })).toBeVisible();
    await audit(page, "exam monitor");
  });

  test("a form embedded in a page is answered in place and counts in its responses", async ({ page }) => {
    const { pageId: formId } = await op(page.request, "forms.create", { title: "Retro check-in", questions: [{ id: "mood", type: "single_choice", title: "How was the sprint?", required: true, options: [{ id: "g", label: "Good" }, { id: "b", label: "Rough" }] }] });
    await op(page.request, "forms.publish", { pageId: formId });
    const { page: host } = await op(page.request, "pages.create", { title: "Team retro" });
    await op(page.request, "blocks.insert", { pageId: host._id, placement: "end", blocks: [{ type: "formEmbed", props: { formPageId: formId } }] });
    await page.goto(`/p/${host._id}`);
    const block = page.getByRole("region", { name: "Retro check-in" });
    await block.getByText("Good", { exact: true }).click();
    await block.getByRole("button", { name: "Submit" }).click();
    await expect(block.getByText("Your response has been recorded.")).toBeVisible();
    await expect(block.getByRole("radio", { name: /^Responses · 1/ })).toBeVisible({ timeout: 10_000 });
    await audit(page, "embedded form");
  });

  test("a readable address opens the form, and resetting the link retires it", async ({ page }) => {
    await op(page.request, "account.setUsername", { username: "formtester" });
    const { pageId } = await op(page.request, "forms.create", { title: "Volunteer sign-up", questions: [{ id: "n", type: "short_text", title: "Name" }] });
    await op(page.request, "forms.publish", { pageId });
    const { path } = await op(page.request, "forms.setLink", { pageId, slug: "volunteers" });
    expect(path).toBe("/formtester/form/volunteers");
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Volunteer sign-up" })).toBeVisible();
    await op(page.request, "forms.rotateLink", { pageId });
    expect((await page.goto(path))?.status()).toBe(404);
  });

  test("exam preview runs the real exam screen and sends nothing", async ({ page }) => {
    const { pageId } = await op(page.request, "forms.create", {
      title: "Practice exam",
      questions: [{ id: "a", type: "single_choice", title: "2 + 2", options: [{ id: "x", label: "4" }, { id: "y", label: "5" }], answerKey: { correct: ["x"] } }],
      settings: { access: "signed_in", quiz: { enabled: true, passPercent: null, release: "immediate", releaseAt: null, showScore: true, showCorrect: true, showExplanations: true, maxAttempts: 1, scoreSelection: "first", shuffleQuestions: false }, exam: { enabled: true, durationMinutes: 10, minSubmitSeconds: null, graceSeconds: 30, cooldownMinutes: null, participants: "signed_in", approved: [], instructions: "", consent: null, requestFullscreen: false } },
    });
    await page.goto(`/p/${pageId}`);
    // Exam settings don't offer form-only choices.
    await page.getByRole("radio", { name: "Settings" }).click();
    await expect(page.getByText("Who can respond")).toHaveCount(0);
    await expect(page.getByText("Allow another response")).toHaveCount(0);
    await page.getByRole("button", { name: "Preview the exam" }).click();
    const preview = page.getByRole("dialog", { name: "Exam preview" });
    await preview.getByRole("button", { name: "Start exam" }).click();
    await expect(preview.getByRole("timer")).toContainText(/\d+:\d\d left/);
    await preview.getByRole("radio", { name: "4", exact: true }).check({ force: true });
    await preview.getByRole("button", { name: "Finish exam" }).click();
    await preview.getByRole("region", { name: /Review before submitting/ }).getByRole("button", { name: /Submit/ }).click();
    await expect(preview.getByText("This was a preview. Nothing was sent or graded.")).toBeVisible();
    await preview.getByRole("button", { name: "Back to editing" }).click();
    const { attempts } = await op(page.request, "forms.attempts", { pageId }, "query");
    expect(attempts).toHaveLength(0);
  });

  test("file questions upload, attach on submit, and download for organizers", async ({ page }) => {
    const { pageId } = await op(page.request, "forms.create", { title: "Applications", questions: [{ id: "cv", type: "file", title: "Your CV", required: true, fileTypes: ["pdf"], maxFiles: 1, maxFileMB: 1 }] });
    const pub = await op(page.request, "forms.publish", { pageId });
    await page.goto(pub.link);
    await page.locator('input[type="file"]').setInputFiles({ name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% test\n") });
    await expect(page.getByRole("button", { name: "Remove cv.pdf" })).toBeVisible();
    await expect(page.getByText(/Uploading/)).toHaveCount(0);
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Your response has been recorded.")).toBeVisible({ timeout: 20_000 });
    await page.goto(`/p/${pageId}`);
    await page.getByRole("radio", { name: /^Responses/ }).click();
    await page.getByRole("radio", { name: "Individual" }).click();
    await expect(page.getByRole("button", { name: /cv\.pdf/ })).toBeVisible();
  });

  test("answers given before the page's scripts load are kept", async ({ page }) => {
    const { pageId } = await op(page.request, "forms.create", {
      title: "Slow connection",
      questions: [
        { id: "name", type: "short_text", title: "Name" },
        { id: "why", type: "long_text", title: "Why" },
        { id: "one", type: "single_choice", title: "Pick one", options: [{ id: "a", label: "Apple" }, { id: "b", label: "Banana" }] },
        { id: "many", type: "multiple_choice", title: "Pick many", options: [{ id: "x", label: "Red" }, { id: "y", label: "Green" }, { id: "z", label: "Blue" }] },
        { id: "list", type: "dropdown", title: "Choose", options: [{ id: "s", label: "Small" }, { id: "l", label: "Large" }] },
        { id: "cv", type: "file", title: "CV", fileTypes: ["pdf"], maxFiles: 1, maxFileMB: 5 },
      ],
    });
    const pub = await op(page.request, "forms.publish", { pageId });
    // Hold every script back until the visitor has filled in the form.
    let release = () => {};
    const filled = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_next/static/**/*.js*", async (route) => {
      await filled;
      await route.continue();
    });
    await page.goto(pub.link, { waitUntil: "commit" });
    await page.getByRole("textbox", { name: /Name/ }).fill("Omar");
    await page.getByRole("textbox", { name: /Why/ }).fill("Because it's quick.");
    await page.getByText("Banana").click();
    await page.getByText("Red").click();
    await page.getByText("Blue").click();
    await page.getByRole("combobox", { name: /Choose/ }).selectOption({ label: "Large" });
    await page.locator('input[type="file"]').setInputFiles({ name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% test\n") });
    release();

    await expect(page.getByRole("button", { name: "Remove cv.pdf" })).toBeVisible();
    await expect(page.getByText(/Uploading/)).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: /Name/ })).toHaveValue("Omar");
    await expect(page.getByRole("checkbox", { name: "Red" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Green" })).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Blue" })).toBeChecked();
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Your response has been recorded.")).toBeVisible({ timeout: 20_000 });
    // What was saved, not just what's on screen.
    const saved = await (await page.request.post("/api/local/ops", { data: { op: "forms.responses", args: { pageId }, kind: "query" } })).text();
    for (const text of ["Omar", "Because it's quick.", "Banana", "Red", "Blue", "Large", "cv.pdf"]) expect(saved).toContain(text);
    expect(saved).not.toContain('"text":"Apple"');
  });

  test("an uploaded photo shows as a thumbnail in the response database and opens full size", async ({ page }) => {
    const { pageId, databaseId } = await op(page.request, "forms.create", { title: "Damage reports", questions: [{ id: "photo", type: "file", title: "Photo", required: true, fileTypes: ["image"], maxFiles: 2, maxFileMB: 5 }] });
    const pub = await op(page.request, "forms.publish", { pageId });
    await page.goto(pub.link);
    // A real 1×1 PNG.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    await page.locator('input[type="file"]').setInputFiles({ name: "dent.png", mimeType: "image/png", buffer: png });
    await expect(page.getByRole("button", { name: "Remove dent.png" })).toBeVisible();
    await expect(page.getByText(/Uploading/)).toHaveCount(0);
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Your response has been recorded.")).toBeVisible({ timeout: 20_000 });
    await page.goto(`/p/${databaseId}`);
    // The cell shows the picture; opening the cell lists the file with a preview.
    const cell = page.getByRole("cell", { name: /dent\.png/ });
    await expect(cell.locator("img")).toBeVisible();
    await cell.click();
    await page.getByRole("button", { name: "Preview dent.png" }).click();
    const dialog = page.getByRole("dialog", { name: "dent.png" });
    await expect(dialog.getByRole("img", { name: "dent.png" })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Download" })).toBeVisible();
    await audit(page, "file preview");
  });

  test("Arabic forms read right to left without horizontal scrolling", async ({ page }) => {
    const { pageId } = await op(page.request, "forms.create", { title: "استبيان الرضا", description: "شكراً لمشاركتك", questions: [{ id: "q", type: "single_choice", title: "ما مدى رضاك؟", options: [{ id: "a", label: "راضٍ" }, { id: "b", label: "غير راضٍ" }] }] });
    const pub = await op(page.request, "forms.publish", { pageId });
    await page.goto(pub.link);
    await expect(page.locator('[dir="rtl"]').first()).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.getByText("راضٍ", { exact: true }).click();
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Your response has been recorded.")).toBeVisible();
  });

  test("dashboard charts render live with a table view", async ({ page }) => {
    const { id } = await op(page.request, "gallery.install", { key: "sales-dashboard" });
    await page.goto(`/p/${id}`);
    await expect(page.getByText("Pipeline value by stage").first()).toBeVisible();
    const tables = page.getByRole("button", { name: "View as table" });
    await expect(tables.first()).toBeVisible();
    await tables.first().click();
    await expect(page.getByRole("cell", { name: "Proposal" }).first()).toBeVisible();
    await audit(page, "dashboard");
  });
});
