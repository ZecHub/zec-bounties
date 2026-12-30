import { test, expect } from "@playwright/test";

const task = {
  id: "open-feed-1", title: "Open feed bounty", description: "Local fixture",
  createdBy: "fixture-creator", createdByUser: { id: "fixture-creator", name: "Fixture Creator", role: "ADMIN" },
  bountyAmount: 0.01, dateCreated: "2026-10-01T12:00:00.000Z", timeToComplete: "2099-10-06T12:00:00.000Z",
  status: "TO_DO", isApproved: true, isPaid: false, isPrivate: false, difficulty: "EASY",
  categoryId: "Web Development", chain: "MAIN",
};

const user = { id: "open-feed-hunter", name: "Open Feed Tester", role: "HUNTER", UA_address: "fixture-only" };

// "/" is the board for visitors, "/home" the one for signed-in hunters.
for (const path of ["/home", "/"]) {
  test(`a failing Open feed on ${path} waits between attempts and then recovers`, async ({ page }) => {
    let failing = true;
    let failedRequests = 0;
    const signedIn = path === "/home";
    await page.addInitScript((user) => {
      // Keep the daily facts pop-up from covering the board
      localStorage.setItem("dailyFactsSeen", new Date().toLocaleDateString("en-CA"));
      if (!user) return;
      localStorage.setItem("authToken", "open-feed-fixture-token");
      localStorage.setItem("currentUser", JSON.stringify(user));
      localStorage.setItem("zecBountiesPushAttempted", String(Date.now()));
    }, signedIn ? user : null);
    await page.routeWebSocket("ws://localhost:9000/**", () => {});
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.port === "3127" && !url.pathname.startsWith("/api/")) return route.continue();
      if (!["127.0.0.1", "localhost"].includes(url.hostname)) return route.abort();
      if (url.pathname === "/auth/me") return route.fulfill(signedIn ? { json: { user } } : { status: 401, json: {} });
      if (url.pathname === "/api/notifications") return route.fulfill({ json: { notifications: [], unreadCount: 0 } });
      if (url.pathname === "/api/bounties/open") {
        if (failing) {
          failedRequests++;
          return route.fulfill({ status: 500, json: { error: "fixture" } });
        }
        return route.fulfill({ json: { data: [task], total: 1, page: 1, limit: 20 } });
      }
      if (url.pathname === "/api/bounties") return route.fulfill({ json: { data: [], total: 0, page: 1, limit: 20 } });
      return route.fulfill({ json: [] });
    });

    await page.goto(path);
    await expect.poll(() => failedRequests).toBeGreaterThan(0);
    // Less than the pause between attempts. Strict Mode may repeat the first one.
    await page.waitForTimeout(3000);
    expect(failedRequests).toBeLessThanOrEqual(3);

    failing = false;
    await expect(page.getByText(task.title, { exact: true })).toBeVisible({ timeout: 15000 });
  });
}
