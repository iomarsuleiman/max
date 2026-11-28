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
    await page.getByRole("textbox", { name: "Question" }).last().fill("Anything else?");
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
    await expect(page.getByText(/Quiz · 12 points/)).toBeVisible();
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
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await page.getByRole("radio", { name: "4", exact: true }).check();
    await expect(page.getByText("All answers saved")).toBeVisible({ timeout: 10_000 });
    const timer = await page.getByRole("status").filter({ hasText: /\d+:\d\d/ }).first().textContent();
    // Reloading resumes the same attempt and the same deadline.
    await page.reload();
    await expect(page.getByRole("radio", { name: "4", exact: true })).toBeChecked();
    const after = await page.getByRole("status").filter({ hasText: /\d+:\d\d/ }).first().textContent();
    expect(after?.slice(0, 2)).toBe(timer?.slice(0, 2));
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("textbox", { name: "Capital of France" }).fill("paris");
    await page.getByRole("button", { name: /Submit/ }).last().click();
    await expect(page.getByRole("heading", { name: "Review before submitting" })).toBeVisible();
    await page.getByRole("button", { name: "Submit now" }).click();
    await expect(page.getByText("Your results will be shared when they're released.")).toBeVisible();

    await page.goto(`/p/${pageId}`);
    await page.getByRole("radio", { name: "Attempts" }).click();
    await expect(page.getByText("Submitted", { exact: true })).toBeVisible();
    await audit(page, "exam monitor");
  });

  test("file questions upload, attach on submit, and download for organizers", async ({ page }) => {
    const { pageId } = await op(page.request, "forms.create", { title: "Applications", questions: [{ id: "cv", type: "file", title: "Your CV", required: true, fileTypes: ["pdf"], maxFiles: 1, maxFileMB: 1 }] });
    const pub = await op(page.request, "forms.publish", { pageId });
    await page.goto(pub.link);
    await page.locator('input[type="file"]').setInputFiles({ name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% test\n") });
    await expect(page.getByText("cv.pdf")).toBeVisible();
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Your response has been recorded.")).toBeVisible();
    await page.goto(`/p/${pageId}`);
    await page.getByRole("radio", { name: /^Responses/ }).click();
    await page.getByRole("radio", { name: "Individual" }).click();
    await expect(page.getByRole("button", { name: /cv\.pdf/ })).toBeVisible();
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
    await expect(page.getByText("Pipeline value by stage")).toBeVisible();
    const tables = page.getByRole("button", { name: "View as table" });
    await expect(tables.first()).toBeVisible();
    await tables.first().click();
    await expect(page.getByRole("cell", { name: "Proposal" })).toBeVisible();
    await audit(page, "dashboard");
  });
});
