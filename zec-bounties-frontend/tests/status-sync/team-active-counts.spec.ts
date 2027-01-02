import { expect, test } from "@playwright/test";
import { Backend, creator } from "./fixtures";

test("team counts include off-page work and refresh on status changes", async ({ page }) => {
  const api = new Backend(23);
  const user = { ...creator, role: "TEAM" };
  api.rows.forEach((row, i) => Object.assign(row, {
    teamId: i === 22 ? "other" : "north",
    status: i < 20 ? "DONE" : i === 20 ? "IN_REVIEW" : "IN_PROGRESS",
  }));
  await api.attach(page, user);
  const members = [{ userId: user.id, role: "OWNER", user }];
  const northTeam = { id: "north", name: "North", isVerified: true, members };
  await page.route("**/api/teams", route => {
    const activeBountyCount = api.rows.slice(20, 22).filter(b => b.status !== "DONE").length;
    return api.respond(page, route, [
      { ...northTeam, activeBountyCount },
      { id: "south", name: "South", isVerified: true, members, activeBountyCount: 0 },
    ]);
  });
  await page.goto("/teams");
  const count = (label: string) => page.getByText(label, { exact: true }).locator("..");
  const north = page.getByRole("button", { name: /North/ });
  await expect(north).toBeVisible();
  await expect.poll(() => api.sockets.has(page)).toBe(true);
  await page.waitForLoadState("networkidle");
  expect(api.listCalls(page).some(call => call.page === 1)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("teams.png"), fullPage: true });
  await expect(count("Active bounties")).toHaveText(/Active bounties\s*2$/);
  await expect(north).toContainText(/Active\s*2/);
  await expect(page.getByRole("button", { name: /South/ })).toContainText(/Active\s*0/);
  await expect(count("Total members")).toHaveText(/Total members\s*1$/);
  api.broadcast("bounty_status_changed", api.change("sync-21", "DONE"));
  await expect(count("Active bounties")).toHaveText(/Active bounties\s*1$/);
  await expect(north).toContainText(/Active\s*1/);
  // Profile updates carry no count. Keep the aggregate across a rename.
  api.broadcast("team_updated", { ...northTeam, name: "North renamed" });
  await expect(page.getByRole("button", { name: /North renamed/ })).toContainText(/Active\s*1/);

  // The earlier refresh (two active) must not overwrite the latest one (one).
  api.hold.set(page, "/api/teams");
  api.broadcast("bounty_updated", api.change("sync-21", "IN_PROGRESS"));
  await expect.poll(() => api.held.has(page)).toBe(true);
  const next = page.waitForResponse(r => r.url().endsWith("/api/teams"));
  api.broadcast("bounty_updated", api.change("sync-22", "DONE"));
  await next;
  await expect(page.getByText("North", { exact: true })).toBeVisible();
  await api.release(page);
  await page.waitForLoadState("networkidle");
  await expect(count("Active bounties")).toHaveText(/Active bounties\s*1$/);
  expect(api.listCalls(page).filter(call => call.page > 1)).toEqual([]);
});
