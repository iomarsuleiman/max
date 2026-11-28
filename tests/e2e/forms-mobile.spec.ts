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
