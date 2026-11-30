import { expect, test } from "@playwright/test";

async function op<T = any>(request: import("@playwright/test").APIRequestContext, name: string, args: Record<string, unknown>): Promise<T> {
  const res = await request.post("/api/local/ops", { data: { op: name, kind: "mutation", args } });
  const body = await res.json();
  if (body.error) throw new Error(`${name}: ${body.error.message}`);
  return body.result as T;
}

test("Focus mode on a phone: controls stay in reach, the drawer jumps, nothing scrolls sideways", async ({ page }) => {
  const { pageId } = await op(page.request, "forms.create", {
    title: "Phone check",
    settings: { mode: "focus" },
    questions: [
      { id: "a", type: "single_choice", title: "First", options: [{ id: "x", label: "Yes" }, { id: "y", label: "No" }] },
      { id: "b", type: "scale", title: "Second", scale: { min: 0, max: 10, minLabel: "Low", maxLabel: "High" } },
      { id: "c", type: "long_text", title: "Third" },
    ],
  });
  const pub = await op(page.request, "forms.publish", { pageId });
  await page.goto(pub.link);
  await page.getByRole("button", { name: "Start" }).click();
  const next = page.getByRole("button", { name: /^(Skip|Next)$/ });
  await expect(next).toBeInViewport();
  await page.getByText("Yes", { exact: true }).click();
  await next.click();
  await expect(page.getByText("Second")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.getByRole("button", { name: "Questions" }).click();
  const drawer = page.getByRole("dialog", { name: "All questions" });
  await drawer.getByRole("button", { name: /Third/ }).click();
  await expect(page.getByRole("textbox", { name: "Third" })).toBeVisible();
  await page.getByRole("textbox", { name: "Third" }).fill("Works on my phone");
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.getByText("Your response has been recorded.")).toBeVisible();
});


test("Classic Other answers expand below the choice and survive a reload", async ({ page }) => {
  const { pageId } = await op(page.request, "forms.create", {
    title: "Other answers",
    settings: { mode: "classic" },
    questions: [
      { id: "role", type: "single_choice", title: "Role", required: true, allowOther: true, options: [{ id: "dev", label: "Developer" }] },
      { id: "tools", type: "multiple_choice", title: "Tools", allowOther: true, options: [{ id: "one", label: "First tool" }] },
    ],
  });
  const pub = await op(page.request, "forms.publish", { pageId });
  await page.goto(pub.link);
  const role = page.getByRole("radiogroup", { name: "Role" });
  const tools = page.getByRole("group", { name: "Tools" });
  const field = role.getByRole("textbox", { name: "Other answer" });
  await expect(field).toHaveCount(0);
  await role.getByText("Other", { exact: true }).click();
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  const labelBox = await role.getByText("Other", { exact: true }).boundingBox();
  const fieldBox = await field.boundingBox();
  expect(fieldBox!.y).toBeGreaterThan(labelBox!.y + labelBox!.height);
  await field.fill("Designer");
  await tools.getByText("First tool", { exact: true }).click();
  await tools.getByText("Other", { exact: true }).click();
  const customTool = tools.getByRole("textbox", { name: "Other answer" });
  await customTool.fill("Custom tool");
  await expect(page.getByText("Draft saved on this device")).toBeVisible();
  const storageKey = "max:form-draft:" + pub.link.split("/").pop();
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").other?.tools, storageKey)).toBe("Custom tool");
  await page.reload();
  await expect(field).toHaveValue("Designer");
  await expect(customTool).toHaveValue("Custom tool");
  await expect(field).not.toBeFocused();
  await expect(tools.getByRole("checkbox", { name: "First tool" })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await tools.getByText("Other", { exact: true }).click();
  await expect(customTool).toHaveCount(0);
  await role.getByText("Developer", { exact: true }).click();
  await expect(field).toHaveCount(0);
  await role.getByText("Other", { exact: true }).click();
  await field.fill("Designer");
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.getByText("Your response has been recorded.")).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey)).toBeNull();
});

test("Arabic Other option and draft status are localized in the shared renderer", async ({ page }) => {
  const { pageId } = await op(page.request, "forms.create", {
    title: "استبيان قصير",
    questions: [
      { id: "choice", type: "dropdown", title: "ما عملك؟", required: true, allowOther: true, options: [{ id: "dev", label: "مطور" }] },
    ],
  });
  const pub = await op(page.request, "forms.publish", { pageId });
  await page.goto(pub.link);
  await page.getByRole("combobox").selectOption("__other");
  const field = page.getByRole("textbox", { name: "إجابة أخرى" });
  await expect(field).toBeVisible();
  await field.fill("مصمم");
  await expect(page.getByText("تم حفظ المسودة على هذا الجهاز")).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue("مصمم");
});
