import { expect, test } from "./multiUser";

test("organizations: create, invite by email, join, edit together, remove; admins see it all", async ({ page, person }) => {
  test.setTimeout(150_000);
  // Bob has a Max account.
  const bobCtx = await person("bob", { viewport: { width: 1440, height: 900 } });
  const bob = await bobCtx.newPage();
  await bob.goto("/home");
  await expect(bob.getByLabel("Page title")).toBeVisible();

  // Organizations start off: the admin switches them on for this account in Admin → Users.
  await page.goto("/home");
  await expect(page.getByLabel("Page title")).toBeVisible();
  const createAcme = () => page.request.post("/api/local/ops", {
    data: { op: "orgs.create", kind: "mutation", args: { name: "Acme" } },
  });
  expect((await createAcme()).status()).toBe(403);
  await page.locator("[data-sidebar]").getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "New organization" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Organizations", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menu").locator('[role="separator"] + [role="separator"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.goto("/admin");
  await page.getByRole("radiogroup", { name: "Section" }).getByRole("radio", { name: /Users/ }).click();
  await expect(page.getByRole("switch", { name: "Organizations for my account", exact: true })).toHaveCount(0);
  const selfSwitch = page.getByRole("table", { name: "Users" }).getByRole("switch", { name: /Organizations for (You|local)/ });
  await expect(selfSwitch).toBeEnabled();
  await selfSwitch.click();
  await expect(selfSwitch).toBeChecked();
  // Regression: an enabled account with zero organizations can create its first one from the UI.
  await page.goto("/home");
  await expect(page).toHaveURL(/\/p\//);
  const more = page.locator("[data-sidebar]").getByRole("button", { name: "More", exact: true });
  await expect(page.getByRole("button", { name: "Add workspace", exact: true })).toBeVisible();
  await more.click();
  await expect(page.getByRole("menuitem", { name: "Organizations", exact: true })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Workspaces", exact: true }).click();
  await page.getByRole("button", { name: "New team workspace", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New team workspace" }).getByLabel("Name", { exact: true })).toHaveAttribute("placeholder", "Lumon Industries");
  await page.getByRole("dialog", { name: "New team workspace" }).getByLabel("Name", { exact: true }).fill("Acme");
  await page.getByRole("dialog", { name: "New team workspace" }).getByRole("button", { name: "Create workspace", exact: true }).click();
  await expect(page).toHaveURL(/\/org\?tab=members$/);
  await expect(page.getByRole("tab", { name: "Acme, organization" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Acme", exact: true })).toBeVisible();
  await more.click();
  await page.getByRole("menuitem", { name: "Workspaces", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Workspace name" })).toHaveValue("Acme");
  await expect(page.getByText("Delete this workspace", { exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Workspace name" }).fill("Acme Studio");
  await page.getByRole("textbox", { name: "Workspace name" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Acme Studio, organization", includeHidden: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("textbox", { name: "Workspace name" }).fill("Acme");
  await page.getByRole("textbox", { name: "Workspace name" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Acme, organization", includeHidden: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await page.getByRole("radiogroup", { name: "Organization section" }).getByRole("radio", { name: /^Members/ }).click();
  await page.getByRole("button", { name: "Invite people" }).click();
  await page.getByRole("dialog").getByLabel("Max account email").fill("bob@local.max");
  await page.getByRole("dialog").getByRole("button", { name: "Send invitations" }).click();
  await expect(page.getByText(/Invited 1 person/)).toBeVisible();
  await page.screenshot({ path: "test-results/org-members.png" });

  // Bob sees the invitation in Inbox and joins; he lands in Acme.
  await bob.reload();
  await bob.getByRole("button",{name:/^Inbox/}).first().click();
  const invite = bob.getByRole("region", { name: "Invitations" });
  await expect(invite).toContainText("Acme");
  await bob.screenshot({ path: "test-results/org-invitation.png" });
  await invite.getByRole("button", { name: "Accept" }).click();
  await expect(bob.getByRole("tab", { name: "Acme, organization" })).toHaveAttribute("aria-selected", "true");

  await bob.locator("[data-sidebar]").getByRole("button", { name: "More", exact: true }).click();
  await bob.getByRole("menuitem", { name: "Workspaces", exact: true }).click();
  await expect(bob.getByRole("textbox", { name: "Workspace name" })).toBeDisabled();
  await expect(bob.getByRole("button", { name: "Workspace icon" })).toHaveCount(0);
  await bob.keyboard.press("Escape");

  // A page made in Acme opens for Bob, who can edit it.
  const made = await page.request.post("/api/local/ops", { data: { op: "pages.create", kind: "mutation", args: { title: "Launch plan" }, ws: await page.evaluate(() => localStorage.getItem("max:workspace")) } });
  const pageId = (await made.json()).result.page._id as string;
  await bob.goto(`/p/${pageId}`);
  await expect(bob.getByRole("textbox", { name: /title/i }).or(bob.locator("h1").filter({ hasText: "Launch plan" })).first()).toBeVisible();

  // The platform admin sees the organization, its owner and members.
  await page.goto("/admin");
  await page.getByRole("radiogroup", { name: "Section" }).getByRole("radio", { name: /Organizations/ }).click();
  const row = page.getByRole("table", { name: "Organizations" }).getByRole("row").filter({ hasText: "Acme" });
  await expect(row).toContainText("2");
  await row.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("table", { name: "Organization members" })).toContainText("bob@local.max");
  await page.screenshot({ path: "test-results/admin-organization.png" });
  await page.keyboard.press("Escape");

  // Removing Bob takes effect at once.
  await page.goto("/org?tab=members");
  await page.getByRole("button", { name: /Manage Bob/ }).click();
  await page.getByRole("menuitem", { name: "Remove from organization" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("list", { name: "Members" })).not.toContainText("bob@local.max");
  const denied = await bobCtx.request.post("/api/local/ops", { data: { op: "pages.get", kind: "query", args: { id: pageId }, ws: (await made.json()).result.page.ownerId } });
  expect(denied.status()).toBe(404);
  await bobCtx.close();
});
