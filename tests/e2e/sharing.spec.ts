import { expect, test } from "./multiUser";

test("share a page like Notion: invite, comment, edit live, link access and removal", async ({ person }) => {
  test.setTimeout(120_000);
  const alice = await person("alice");
  const bob = await person("bob");
  const cara = await person("cara");
  const a = await alice.newPage();
  const b = await bob.newPage();
  const c = await cara.newPage();

  // Alice writes a page with a sub-page.
  const create = async (title: string, parentId?: string) =>
    (await (await alice.request.post("/api/local/ops", { data: { op: "pages.create", kind: "mutation", args: { title, parentId } } })).json()).result.page as { _id: string };
  const plan = await create("Team plan");
  const milestones = await create("Milestones", plan._id);
  await alice.request.post("/api/local/ops", { data: { op: "documents.writeMarkdown", kind: "mutation", args: { pageId: plan._id, markdown: "Launch on Friday." } } });

  // Bob can't open it yet.
  await b.goto(`/p/${plan._id}`);
  await expect(b.getByText("This page doesn't exist")).toBeVisible();

  // Alice shares it with Bob, who can comment.
  await a.goto(`/p/${plan._id}`);
  await a.getByRole("button", { name: "Share", exact: true }).click();
  const menu = a.getByRole("dialog");
  await menu.getByLabel("Invite by email").fill("bob@example.com");
  await menu.getByRole("combobox", { name: "Access for new people" }).click();
  await a.getByRole("option", { name: "Can comment" }).click();
  await menu.getByRole("button", { name: "Invite" }).click();
  await expect(menu.getByRole("listitem").filter({ hasText: "Pending invitation" })).toBeVisible();

  // Bob must accept from Inbox before it appears under Shared.
  await b.goto("/home");
  const shared = b.getByRole("tree", { name: "Pages shared with you" });
  await expect(shared.getByRole("link",{name:"Team plan"})).toHaveCount(0);
  await b.getByRole("button",{name:/^Inbox/}).first().click();
  await b.getByRole("region",{name:"Invitations"}).getByRole("button",{name:"Accept"}).click();
  await expect(shared.getByRole("link", { name: "Team plan" })).toBeVisible();
  await shared.getByRole("button", { name: "Expand Team plan" }).click();
  await expect(shared.getByRole("link", { name: "Milestones" })).toBeVisible();
  await shared.getByRole("link", { name: "Team plan" }).click();
  await expect(b.locator(".bn-editor")).toContainText("Launch on Friday.");
  await expect(b.locator(".bn-editor")).toHaveAttribute("contenteditable", "false");
  await expect(b.getByLabel("Page title")).toHaveJSProperty("readOnly", true);
  await b.getByRole("button", { name: /^Comments/ }).click();
  await b.getByLabel("New comment").fill("Can we do Thursday?");
  await b.keyboard.press("Enter");
  await expect(b.getByRole("complementary").getByText("Can we do Thursday?")).toBeVisible();

  // Alice sees Bob's comment with his name, and Bob on the page.
  await a.getByRole("button", { name: /^Comments/ }).click();
  const aliceComments = a.getByRole("complementary");
  await expect(aliceComments.getByText("Can we do Thursday?")).toBeVisible({ timeout: 15_000 });
  await expect(aliceComments.getByText("Bob", { exact: true })).toBeVisible();
  await expect(a.getByRole("group", { name: /Also on this page: Bob/ })).toBeVisible({ timeout: 30_000 });

  // Alice upgrades Bob to edit; Bob renames the page and Alice sees it live.
  await a.getByRole("button", { name: "Share", exact: true }).click();
  await a.getByRole("dialog").getByRole("combobox", { name: /Access for Bob/ }).click();
  await a.getByRole("option", { name: "Can edit" }).click();
  await a.keyboard.press("Escape");
  await b.reload();
  await expect(b.locator(".bn-editor")).toHaveAttribute("contenteditable", "true");
  await b.getByLabel("Page title").fill("Team plan v2");
  await b.getByLabel("Page title").press("Tab");
  await expect(a.getByLabel("Page title")).toHaveValue("Team plan v2", { timeout: 15_000 });

  // Anyone with the link: Cara gets view access through it, only through it.
  await c.goto(`/p/${milestones._id}`);
  await expect(c.getByText("This page doesn't exist")).toBeVisible();
  if (!(await a.getByRole("dialog").isVisible())) {
    await a.getByRole("button", { name: "Share", exact: true }).click();
  }
  await a.getByRole("dialog").getByRole("combobox", { name: "Who can open the link" }).click();
  await a.getByRole("option", { name: "Anyone in Max with the link" }).click();
  await expect(a.getByRole("dialog").getByText(/Anyone signed in to Max with the link can open it/)).toBeVisible();
  const token = (await (await alice.request.post("/api/local/ops", { data: { op: "shares.list", kind: "query", args: { pageId: plan._id } } })).json()).result.link.token as string;
  await a.keyboard.press("Escape");
  await c.goto(`/p/${plan._id}?share=${token}`);
  await expect(c.locator(".bn-editor")).toContainText("Launch on Friday.");
  await c.goto(`/p/${milestones._id}`);
  await expect(c.getByLabel("Page title")).toHaveValue("Milestones");

  // Removing Bob, and turning link access off, ends his access (with the link on, the page's
  // address alone lets anyone signed in open it, as in Notion).
  await a.getByRole("button", { name: "Share", exact: true }).click();
  await a.getByRole("dialog").getByRole("combobox", { name: /Access for Bob/ }).click();
  await a.getByRole("option", { name: "Remove" }).click();
  await a.getByRole("dialog").getByRole("combobox", { name: "Who can open the link" }).click();
  await a.getByRole("option", { name: "Only people invited" }).click();
  await b.reload();
  await expect(b.getByText("This page doesn't exist")).toBeVisible();

  await Promise.all([alice.close(), bob.close(), cara.close()]);
});

test("type together live with cursors, publish to the web, and duplicate", async ({ browser, person }) => {
  test.setTimeout(150_000);
  const alice = await person("alice");
  const bob = await person("bob");
  const a = await alice.newPage();
  const b = await bob.newPage();
  const ops = async (op: string, kind: "query" | "mutation", args: Record<string, unknown>) => (await (await alice.request.post("/api/local/ops", { data: { op, kind, args } })).json()).result;
  const page = (await ops("pages.create", "mutation", { title: "Live notes" })).page as { _id: string };
  await ops("documents.writeMarkdown", "mutation", { pageId: page._id, markdown: "Agenda" });
  await ops("shares.invite", "mutation", { pageId: page._id, granteeId: "bob", email: "bob@example.com", name: "Bob", level: "edit" });
  await b.goto("/home");
  await b.getByRole("button",{name:/^Inbox/}).first().click();
  await b.getByRole("region",{name:"Invitations"}).getByRole("button",{name:"Accept"}).click();

  await a.goto(`/p/${page._id}`);
  await b.goto(`/p/${page._id}`);
  const ae = a.locator(".bn-editor");
  const be = b.locator(".bn-editor");
  await expect(ae).toContainText("Agenda");
  await expect(be).toContainText("Agenda");
  await expect(be).toHaveAttribute("contenteditable", "true");

  // Both type at the same time, in different places; nothing is lost and nobody gets a conflict.
  // At human speed: a key pressed within a few milliseconds of moving the caret can land before the
  // editor has read the move (ProseMirror ignores caret changes briefly after it redraws).
  const human = { delay: 40 };
  await ae.getByText("Agenda").click();
  await expect(ae).toBeFocused();
  await a.keyboard.press("End", human);
  await a.keyboard.type(" for Monday", human);
  await be.getByText("Agenda").click();
  await expect(be).toBeFocused();
  await b.keyboard.press("End", human);
  await b.keyboard.press("Enter", human);
  await b.keyboard.type("Bob was here", human);
  await expect(ae).toContainText("Agenda for Monday");
  await expect(ae).toContainText("Bob was here", { timeout: 15_000 });
  await expect(be).toContainText("Agenda for Monday", { timeout: 15_000 });
  // Alice sees Bob's labeled cursor.
  await expect(a.locator(".collaboration-cursor__caret, .bn-collaboration-cursor__base").first()).toBeAttached({ timeout: 15_000 });
  await expect(a.getByText("This page changed somewhere else")).toHaveCount(0);

  // The merged page is saved for search, history and assistants.
  await expect
    .poll(async () => (await ops("documents.get", "query", { pageId: page._id, format: "markdown" })).markdown as string, { timeout: 20_000 })
    .toMatch(/Agenda for Monday[\s\S]*Bob was here/);

  // An assistant edit reaches everyone in the room instead of being overwritten.
  await ops("documents.writeMarkdown", "mutation", { pageId: page._id, markdown: "Rewritten by an assistant" });
  await expect(ae).toContainText("Rewritten by an assistant", { timeout: 20_000 });
  await expect(be).toContainText("Rewritten by an assistant", { timeout: 20_000 });

  // Publish to the web: anyone can read it without an account, read-only.
  await a.getByRole("button", { name: "Share", exact: true }).click();
  await a.getByRole("tab", { name: "Publish" }).click();
  await a.getByRole("dialog").getByRole("button", { name: "Publish", exact: true }).click();
  await expect(a.getByRole("dialog").getByText("Live on the web")).toBeVisible();
  await a.keyboard.press("Escape");
  const published = (await ops("sites.get", "query", { pageId: page._id })) as { site: { slug: string } | null; handle: string | null };
  expect(published.site?.slug).toBeTruthy();
  // Settings → Sharing lists it as shared with Bob and published.
  await a.goto("/home?settings=sharing");
  const sharingSettings = a.getByRole("dialog", { name: "Settings", exact: true });
  await expect(sharingSettings.getByRole("heading", { name: "Sharing" })).toBeVisible();
  await expect(sharingSettings.getByText("Live notes").first()).toBeVisible();
  await expect(sharingSettings.getByText(/1 person: Bob/).first()).toBeVisible();
  await expect(sharingSettings.getByText("Published to the web").first()).toBeVisible();
  await a.keyboard.press("Escape");
  const visitor = await browser.newContext();
  const v = await visitor.newPage();
  await v.goto(published.handle ? `/${published.handle}/${published.site!.slug}` : `/site/${published.site!.slug}`);
  await expect(v.getByRole("heading", { name: "Live notes" })).toBeVisible();
  await expect(v.locator(".bn-editor")).toContainText("Rewritten by an assistant");
  await expect(v.locator(".bn-editor")).toHaveAttribute("contenteditable", "false");

  // Published pages use a compact but accessible duplicate action on phones.
  await v.setViewportSize({ width: 320, height: 700 });
  const copyLink = v.getByRole("button", { name: "Duplicate page", exact: true });
  await expect(copyLink).toBeVisible();
  await expect(copyLink.locator("span")).toBeHidden();
  expect(await v.locator(".site-header-inner").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Bob duplicates the shared page into his own workspace.
  await b.getByRole("button", { name: "Duplicate page", exact: true }).click();
  await expect(b).not.toHaveURL(new RegExp(page._id), { timeout: 15_000 });
  await expect(b.locator(".bn-editor")).toContainText("Rewritten by an assistant");
  await expect(b.getByLabel("Page title")).toHaveValue(/Live notes/);
  await expect(b.locator(".bn-editor")).toHaveAttribute("contenteditable", "true");

  await Promise.all([alice.close(), bob.close(), visitor.close()]);
});

test("existing personal teamspaces remain accessible and shareable", async ({ person }) => {
  test.setTimeout(120_000);
  const alice = await person("alice");
  const bob = await person("bob");
  const a = await alice.newPage();
  const b = await bob.newPage();
  await a.goto("/home");
  await expect(a.getByRole("region", { name: "Teamspaces" })).toHaveCount(0);
  const result = await alice.request.post("/api/local/ops", {
    data: { op: "pages.create", kind: "mutation", args: { title: "Book club", teamspace: true } },
  });
  expect(result.ok()).toBeTruthy();
  const { page } = (await result.json()).result;
  await a.goto(`/p/${page._id}`);
  await expect(a.getByLabel("Page title")).toHaveValue("Book club");
  await expect(a.getByRole("tree", { name: "Your teamspaces" }).getByRole("link", { name: /Book club/ })).toBeVisible();
  await expect(a.getByRole("button", { name: "New teamspace" })).toHaveCount(0);
  await a.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = a.getByRole("dialog");
  await dialog.getByLabel("Invite by email").fill("bob@example.com");
  await dialog.getByRole("combobox", { name: "Access for new people" }).click();
  await a.getByRole("option", { name: "Can edit" }).click();
  await dialog.getByRole("button", { name: "Invite" }).click();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Pending invitation" })).toBeVisible();
  // It's not listed under Private.
  await expect(a.getByRole("tree", { name: "Pages" }).getByRole("link", { name: /Book club/ })).toHaveCount(0);

  // Bob finds it under Teamspaces (not Shared) and can add pages to it.
  await b.goto("/home");
  await b.getByRole("button",{name:/^Inbox/}).first().click();
  await b.getByRole("region",{name:"Invitations"}).getByRole("button",{name:"Accept"}).click();
  const his = b.getByRole("tree", { name: "Teamspaces you're in" });
  await expect(his.getByRole("link", { name: /Book club/ })).toBeVisible();
  await expect(b.getByRole("tree", { name: "Pages shared with you" }).getByRole("link", { name: /Book club/ })).toHaveCount(0);
  await his.getByRole("link", { name: /Book club/ }).click();
  await expect(b.locator(".bn-editor")).toHaveAttribute("contenteditable", "true");
  await Promise.all([alice.close(), bob.close()]);
});

test("invite links: open a teamspace's link and join it", async ({ person }) => {
  test.setTimeout(120_000);
  const alice = await person("alice");
  const dana = await person("dana");
  const ops = async (op: string, kind: "query" | "mutation", args: Record<string, unknown>) => (await (await alice.request.post("/api/local/ops", { data: { op, kind, args } })).json()).result;
  const team = (await ops("pages.create", "mutation", { title: "Design crew", teamspace: true })).page as { _id: string };
  const a = await alice.newPage();
  await a.goto(`/p/${team._id}`);
  await a.getByRole("button", { name: "Share", exact: true }).click();
  await a.getByRole("dialog").getByRole("combobox", { name: "Who can open the link" }).click();
  await a.getByRole("option", { name: "Anyone in Max with the link" }).click();
  await expect(a.getByRole("dialog").getByRole("button", { name: "Copy invite link" })).toBeVisible();
  await a.keyboard.press("Escape");

  // Dana opens the link, sees the invitation and joins; the teamspace is in her sidebar from then on.
  const d = await dana.newPage();
  await d.goto(`/p/${team._id}`);
  const invite = d.getByRole("region", { name: "Invitation" });
  await expect(invite).toContainText("Design crew");
  await invite.getByRole("button", { name: "Join teamspace" }).click();
  await expect(invite).toHaveCount(0);
  await expect(d.getByRole("tree", { name: "Teamspaces you're in" }).getByRole("link", { name: /Design crew/ })).toBeVisible();
  // She's listed as a member in the owner's Share menu.
  await a.reload();
  await a.getByRole("button", { name: "Share", exact: true }).click();
  await expect(a.getByRole("dialog").getByRole("listitem").filter({ hasText: "Dana" })).toBeVisible();
  await Promise.all([alice.close(), dana.close()]);
});
