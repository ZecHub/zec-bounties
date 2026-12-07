import { test, expect } from "@playwright/test";
import { APP_URL, Backend, admin, bounty, cards, column, copy, creator, hunter, loadTwenty, pill } from "./fixtures";

test("All Bounties already moves a loaded card on a direct status event", async ({ page }) => {
  const api = new Backend(25);
  await api.open(page);
  await loadTwenty(page);
  const pagesBefore = api.listCalls(page).map(c => c.page);
  api.broadcast("bounty_status_changed", api.change("sync-15", "IN_REVIEW"));
  await column(page, "In Review").click();
  await expect(page.getByText("Status bounty 15", { exact: true })).toBeVisible();
  await expect(cards(page)).toHaveCount(1);
  expect(api.listCalls(page).map(c => c.page)).toEqual(pagesBefore);
  await column(page, "All").click();
  await expect(cards(page)).toHaveCount(25);
  expect(new Set(await cards(page).allTextContents()).size).toBe(25);
});

test("My Bounties updates counts and filters without adding unrelated records", async ({ page }, info) => {
  const api = new Backend();
  await api.open(page, "/my-bounties");
  const requests = api.calls.get(page)!.length;
  await pill(page, "In Review").click();
  await expect(page.getByText("No bounties with this status.")).toBeVisible();
  await pill(page, "In Progress").click();
  expect(api.calls.get(page)!.length).toBe(requests);
  expect(api.rows[0].status).toBe("IN_PROGRESS");

  api.broadcast("bounty_status_changed", api.change("sync-1", "IN_REVIEW"));
  await expect(pill(page, "In Progress")).toBeVisible();
  await expect(pill(page, "In Review")).toBeVisible();
  await expect(page.getByText("No bounties with this status.")).toBeVisible();
  await pill(page, "In Review").click();
  await expect(page.getByText("Status bounty 1", { exact: true })).toBeVisible();

  const unrelated = { ...bounty(99, "DONE"), createdBy: "someone-else", assignee: "someone-else", assignees: [] };
  api.broadcast("bounty_updated", unrelated);
  api.broadcast("bounty_updated", api.rows[0]);
  await pill(page, "All").click();
  await expect(pill(page, "All")).toBeVisible();
  await expect(page.getByText("Status bounty 99", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("my-bounties-updated.png"), fullPage: true });
});

for (const path of ["/home", "/my-bounties"]) {
  test(path + " ignores an unversioned event before the first dated update", async ({ page }) => {
    const api = new Backend();
    await api.open(page, path);
    api.broadcast("bounty_updated", { ...api.rows[0], status: "DONE", updatedAt: undefined });
    const updated = api.change("sync-1", "IN_PROGRESS");
    api.broadcast("bounty_updated", {
      id: updated.id, updatedAt: updated.updatedAt, title: "After unversioned update",
    });
    await expect(page.getByText("After unversioned update", { exact: true })).toBeVisible();
    if (path === "/home") {
      await column(page, "In Progress").click();
      await expect(page.getByText("After unversioned update", { exact: true })).toBeVisible();
      await column(page, "Done").click();
      await expect(page.getByText("After unversioned update", { exact: true })).toHaveCount(0);
    } else {
      await expect(pill(page, "In Progress")).toBeVisible();
      await expect(pill(page, "Done")).toBeVisible();
    }
  });

  test(path + " keeps open bounty details current after remote changes", async ({ page }) => {
    const api = new Backend();
    api.rows[0] = bounty(1, "TO_DO");
    await api.open(page, path);
    await page.getByText("Status bounty 1", { exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Bounty not yet approved")).toBeVisible();
    api.broadcast("bounty_status_changed", api.change("sync-1", "IN_PROGRESS"));
    await expect(dialog.getByRole("button", { name: "Submit work", exact: true })).toBeVisible();
    api.broadcast("bounty_status_changed", api.change("sync-1", "DONE"));
    await expect(dialog.getByRole("button", { name: "Submit work", exact: true })).toHaveCount(0);
    await expect(dialog).toBeVisible();
  });

  test(path + " applies a submission response for the actor and broadcasts to another user", async ({ page, browser }, info) => {
    const api = new Backend(25);
    const target = api.rows[14];
    api.staleDetails.set(target.id, copy(target));
    await api.open(page, path);
    if (path === "/home") await loadTwenty(page);
    const other = await browser.newPage({ baseURL: APP_URL, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
    try {
      await api.open(other, "/home", creator);
      await loadTwenty(other);
      const pagesBefore = api.listCalls(other).map(c => c.page);
      await page.getByText(target.title, { exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("What did you deliver?").fill("Completed the fixture task.");
      await dialog.getByLabel("Link 1", { exact: true }).fill("https://example.invalid/work");
      await dialog.getByRole("button", { name: "Submit work", exact: true }).click();
      await expect(dialog.getByText("Work submitted", { exact: true })).toBeVisible();
      // Close the modal so background pills/tabs are accessible.
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toHaveCount(0);
      if (path === "/home") {
        await column(page, "In Review").click();
        await expect(page.getByText(target.title, { exact: true })).toBeVisible();
      } else {
        await expect(pill(page, "In Review")).toBeVisible();
        await expect(pill(page, "In Progress")).toBeVisible();
      }
      await column(other, "In Review").click();
      await expect(other.getByText(target.title, { exact: true })).toBeVisible();
      expect(api.listCalls(other).map(c => c.page)).toEqual(pagesBefore);
      expect(api.calls.get(page)!.filter(c => c.method === "GET" && c.path === "/api/bounties/" + target.id)).toHaveLength(0);
      await other.screenshot({ path: info.outputPath("connected-viewer-after-submission.png"), fullPage: true });
      await column(other, "All").click();
      await expect(cards(other)).toHaveCount(25);
      expect(new Set(await cards(other).allTextContents()).size).toBe(25);
    } finally {
      await other.close();
    }
  });
}

test("a late My Bounties response cannot undo an event received while loading", async ({ page }) => {
  const api = new Backend();
  await api.open(page, "/my-bounties");
  await page.getByText("Status bounty 1", { exact: true }).click();
  api.hold.set(page, "/api/bounties/mine");
  await page.keyboard.press("Escape");
  await expect.poll(() => api.held.has(page) && api.sockets.has(page)).toBe(true);
  api.broadcast("bounty_updated", api.change("sync-1", "DONE"));
  await api.release(page);
  await expect(pill(page, "Done")).toBeVisible();
  await expect(pill(page, "In Progress")).toBeVisible();
});

test("a delayed next page keeps newer statuses and pagination deduplication", async ({ page }) => {
  const api = new Backend(24);
  await api.open(page);
  await expect(cards(page)).toHaveCount(24);
  api.rows.unshift(bounty(0));
  api.broadcast("bounty_updated", api.change("sync-15", "IN_REVIEW"));
  await column(page, "In Review").click();
  await expect(page.getByText("Status bounty 15", { exact: true })).toBeVisible();
  await column(page, "All").click();
  await expect(cards(page)).toHaveCount(24);
  expect(new Set(await cards(page).allTextContents()).size).toBe(24);
});

test("direct status mutations update the actor and My Bounties, ignoring older events and responses", async ({ page, browser }, info) => {
  const api = new Backend();
  api.rows[0] = bounty(1, "TO_DO");
  await api.open(page, "/admin", admin);
  const viewer = await browser.newPage({ baseURL: APP_URL, serviceWorkers: "block" });
  try {
    await api.open(viewer, "/my-bounties");
    const pagesBefore = api.listCalls(page).length;
    for (const [menu, label] of [["Set In Progress", "In Progress"], ["Set In Review", "In Review"], ["Set To Do", "Todo"]]) {
      await page.getByRole("button", { name: "Actions for Status bounty 1", exact: true }).click();
      await page.getByRole("menuitem", { name: menu, exact: true }).click();
      await expect(page.getByRole("row").filter({ hasText: "Status bounty 1" }).getByText(label === "Todo" ? "To Do" : label, { exact: true })).toBeVisible();
      await expect(pill(viewer, label)).toBeVisible();
    }

    api.hold.set(page, "/api/bounties/sync-1/status");
    await page.getByRole("button", { name: "Actions for Status bounty 1", exact: true }).click();
    await page.getByRole("menuitem", { name: "Set In Review", exact: true }).click();
    await expect.poll(() => api.held.has(page)).toBe(true);
    const old = copy(api.rows[0]);
    api.broadcast("bounty_status_changed", api.change("sync-1", "DONE"));
    await expect(pill(viewer, "Done")).toBeVisible();
    await api.release(page);
    api.broadcast("bounty_updated", old);
    await expect(page.getByRole("row").filter({ hasText: "Status bounty 1" }).getByText("Done", { exact: true })).toBeVisible();
    await expect(pill(viewer, "Done")).toBeVisible();
    expect(api.listCalls(page)).toHaveLength(pagesBefore);
    await expect(page.getByRole("button", { name: /Active Bounties/ })).toContainText("0");
    await viewer.screenshot({ path: info.outputPath("direct-status-my-bounties.png"), fullPage: true });
  } finally {
    await viewer.close();
  }
});

for (const path of ["/home", "/my-bounties"]) {
  test(path + " resubmission uses the returned bounty for the actor and the event for another user", async ({ page, browser }) => {
    const api = new Backend();
    api.submissions = [{ id: "revision-fixture", bountyId: "sync-1", submittedBy: hunter.id,
      submitterUser: hunter, status: "needs_revision", submittedAt: new Date(Date.now() - 3600000).toISOString(),
      description: "Initial work", deliverableUrl: "https://example.invalid/work", reviewNotes: "Please update this work" }];
    await api.open(page, path);
    const other = await browser.newPage({ baseURL: APP_URL, serviceWorkers: "block" });
    try {
      await api.open(other, "/my-bounties", creator);
      await page.getByText("Status bounty 1", { exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Edit and resubmit")).toBeVisible();
      await dialog.getByRole("button", { name: "Edit", exact: true }).click();
      await dialog.getByLabel("Work description").fill("Completed the requested revision");
      await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(dialog.getByText("Completed the requested revision")).toBeVisible();
      await expect(dialog.getByText("Edit and resubmit")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toHaveCount(0);
      if (path === "/home") {
        await column(page, "In Review").click();
        await expect(page.getByText("Status bounty 1", { exact: true })).toBeVisible();
      } else {
        await expect(pill(page, "In Review")).toBeVisible();
      }
      await expect(pill(other, "In Review")).toBeVisible();
    } finally {
      await other.close();
    }
  });
}

for (const action of ["Approve", "Revise", "Reject"]) {
  test("review " + action + " updates the actor and both viewer pages without resetting lists", async ({ page, browser }, info) => {
    const api = new Backend(25);
    api.rows[14].status = "IN_REVIEW";
    api.submissions = [{ id: "review-fixture", bountyId: "sync-15", submittedBy: hunter.id,
      submitterUser: hunter, status: "pending", submittedAt: new Date(Date.now() - 3600000).toISOString(),
      description: "Fixture ready for review", deliverableUrl: "https://example.invalid/work" }];
    await api.open(page, "/admin", admin);
    const viewers = await Promise.all(["/home", "/my-bounties"].map(async path => {
      const viewer = await browser.newPage({ baseURL: APP_URL, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
      await api.open(viewer, path);
      if (path === "/home") await loadTwenty(viewer);
      return viewer;
    }));
    const pagesBefore = api.listCalls(viewers[0]).map(c => c.page);
    try {
      await viewers[1].getByText("Status bounty 15", { exact: true }).click();
      await expect(viewers[1].getByRole("dialog").getByText("Work submitted", { exact: true })).toBeVisible();
      await expect(viewers[1].getByRole("dialog").getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
      await viewers[1].getByRole("dialog").getByRole("button", { name: "Close" }).click();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const actions = page.getByRole("button", { name: "Actions for Status bounty 15", exact: true });
      await expect(actions).toBeVisible();
      await actions.click();
      await page.getByRole("menuitem", { name: /Review Submissions/ }).click();
      await page.getByRole("dialog").getByRole("button", { name: action, exact: true }).click();
      const status = action === "Approve" ? "Done" : "In Progress";
      const row = page.getByRole("row", { includeHidden: true }).filter({ hasText: "Status bounty 15" });
      await expect(row.getByText(status, { exact: true })).toHaveCount(1);
      await column(viewers[0], status).click();
      await expect(viewers[0].getByText("Status bounty 15", { exact: true })).toBeVisible();
      await expect(pill(viewers[1], "In Review")).toBeVisible();
      await expect(pill(viewers[1], status)).toBeVisible();
      expect(api.listCalls(viewers[0]).map(c => c.page)).toEqual(pagesBefore);
      if (action === "Revise") {
        // Re-open the bounty on the viewer to confirm the revision UI.
        await viewers[1].getByText("Status bounty 15", { exact: true }).click();
        await expect(viewers[1].getByRole("dialog").getByText("Edit and resubmit")).toBeVisible();
      }
      await viewers[1].screenshot({ path: info.outputPath("my-bounties-after-review.png"), fullPage: true });
    } finally {
      await Promise.all(viewers.map(viewer => viewer.close()));
    }
  });
}
