import { test, expect, type Page, type WebSocketRoute } from "@playwright/test";

const user = {
  id: "pagination-hunter",
  name: "Pagination Tester",
  role: "HUNTER",
  UA_address: "fixture-only",
};

function bounty(index: number) {
  return {
    id: `pagination-${index}`,
    title: `Pagination bounty ${String(index).padStart(2, "0")}`,
    description: "Local pagination regression fixture",
    createdBy: "fixture-creator",
    createdByUser: {
      id: "fixture-creator",
      name: "Fixture Creator",
      role: "ADMIN",
    },
    bountyAmount: 0.01,
    dateCreated: new Date(Date.UTC(2026, 8, 29, 12, -index)).toISOString(),
    timeToComplete: "2099-10-06T12:00:00.000Z",
    status: "TO_DO",
    isApproved: true,
    isPaid: false,
    isPrivate: false,
    difficulty: "EASY",
    categoryId: "Web Development",
    chain: "MAIN",
  };
}

async function openBoard(
  page: Page,
  count: number,
  options: {
    rows?: ReturnType<typeof bounty>[];
    teams?: Array<{ id: string; name: string }>;
    path?: string;
  } = {},
) {
  const rows = options.rows ?? Array.from({ length: count }, (_, i) => bounty(i + 1));
  const requestedPages: number[] = [];
  let socket: WebSocketRoute | undefined;

  await page.addInitScript((user) => {
    localStorage.setItem("authToken", "pagination-fixture-token");
    localStorage.setItem("currentUser", JSON.stringify(user));
    // Avoid prompting for notification permission during the test.
    localStorage.setItem("zecBountiesPushAttempted", String(Date.now()));
  }, user);

  await page.routeWebSocket("ws://localhost:9000/**", (ws) => { socket = ws; });
  await page.routeWebSocket("ws://localhost:9001/**", (ws) => { socket = ws; });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:3127") return route.continue();
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (!["http://localhost:9000", "http://localhost:9001"].includes(url.origin)) return route.abort();
    if (route.request().method() !== "GET") return route.abort();

    let json: unknown = [];
    if (url.pathname === "/api/notifications") json = { notifications: [], unreadCount: 0 };
    if (url.pathname === "/auth/me") json = { user };
    if (url.pathname === "/api/bounties/categories") {
      json = [{ id: "Web Development", name: "Web Development" }];
    }
    if (url.pathname === "/api/teams/public") {
      json = options.teams ?? [];
    }
    if (url.pathname === "/api/notifications") {
      json = { notifications: [], unreadCount: 0 };
    }
    // Team filter switches the board to /api/teams/:id/bounties.
    // Return the matching rows so client-side filters still have data.
    const teamBountiesMatch = url.pathname.match(/^\/api\/teams\/([^/]+)\/bounties$/);
    if (teamBountiesMatch) {
      const teamId = teamBountiesMatch[1];
      const teamRows = rows.filter((row) => row.teamId === teamId);
      json = {
        data: teamRows,
        total: teamRows.length,
        page: 1,
        limit: 50,
      };
    }
    if (url.pathname === "/api/bounties") {
      const pageNumber = Number(url.searchParams.get("page"));
      const limit = Number(url.searchParams.get("limit"));
      requestedPages.push(pageNumber);
      json = {
        data: rows.slice((pageNumber - 1) * limit, pageNumber * limit),
        total: rows.length,
        page: pageNumber,
        limit,
      };
    }
    await route.fulfill({ json });
  });

  await page.goto(options.path ?? "/home");
  await expect(page.getByRole("heading", { name: "All Bounties" })).toBeVisible();
  await expect.poll(() => Boolean(socket)).toBe(true);

  // React Strict Mode may run the initial fetch twice in development.
  expect(requestedPages.every((pageNumber) => pageNumber === 1)).toBe(true);
  requestedPages.length = 0;

  return {
    rows,
    requestedPages,
    send: (type: string, payload: unknown = {}) =>
      socket!.send(JSON.stringify({ type, payload })),
  };
}

const cards = (page: Page) =>
  page.getByRole("heading", { name: /^Pagination bounty \d+$/ });
const card = (page: Page, title: string) =>
  page.getByRole("heading", { name: title, exact: true });
const nextPage = (page: Page) =>
  page.getByRole("button", { name: "Next page" });
const previousPage = (page: Page) =>
  page.getByRole("button", { name: "Previous page" });

test("team links navigate independently of the bounty card modal", async ({ page }) => {
  const row = {
    ...bounty(1),
    teamId: "team-a",
    team: { id: "team-a", name: "Alpha Team", logo: null },
  };
  await openBoard(page, 1, {
    rows: [row],
    teams: [{ id: "team-a", name: "Alpha Team" }],
  });

  const logoLink = page.getByRole("link", {
    name: "View Alpha Team bounty board",
  });
  const nameLink = page.getByRole("link", {
    name: "Alpha Team",
    exact: true,
  });

  await expect(logoLink).toHaveAttribute("href", "/teams/team-a");
  await expect(nameLink).toHaveAttribute("href", "/teams/team-a");

  await card(page, "Pagination bounty 01").click();
  const detailDialog = page.getByRole("dialog");
  await expect(detailDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detailDialog).toBeHidden();

  await logoLink.click();
  await expect(page).toHaveURL(/\/teams\/team-a$/);
  await page.goBack();
  await expect(nameLink).toBeVisible();
  await nameLink.click();
  await expect(page).toHaveURL(/\/teams\/team-a$/);
});

async function openFilters(page: Page) {
  const panel = page.getByRole("dialog");
  if (await panel.isVisible().catch(() => false)) return;
  await page.getByRole("button", { name: "Filters" }).click();
  await panel.waitFor({ state: "visible" });
}

async function selectFilter(page: Page, label: string, optionLabel: string) {
  await openFilters(page);
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("option", { name: optionLabel }).click();
}


test("combines shareable bounty filters and keeps them when reopened on mobile", async ({ page }) => {
  const rows = Array.from({ length: 10 }, (_, index) => {
    const row = bounty(index + 1);
    return {
      ...row,
      title: `Pagination bounty ${String(index + 1).padStart(2, "0")}`,
      bountyAmount: index === 0 ? 0.25 : index === 1 ? 4 : 0.25,
      dateCreated: new Date(Date.UTC(2026, 8, index + 1, 12)).toISOString(),
      timeToComplete: new Date(
        Date.UTC(2026, 9, index === 0 ? 7 : 20),
      ).toISOString(),
      status:
        index === 2
          ? "IN_PROGRESS"
          : index === 3
            ? "IN_REVIEW"
            : "TO_DO",
      teamId: index === 4 ? "team-b" : "team-a",
      team: {
        id: index === 4 ? "team-b" : "team-a",
        name: index === 4 ? "Beta Team" : "Alpha Team",
      },
      targetRepo: index === 0 || index === 9 ? "namada" : null,
      description:
        index === 0 || index === 9 ? "A shielded wallet task" : "Other work",
    };
  });
  const fixture = await openBoard(page, rows.length, {
    rows,
    teams: [
      { id: "team-a", name: "Alpha Team" },
      { id: "team-b", name: "Beta Team" },
    ],
  });

  await selectFilter(page, "Status", "Assigned");
  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, "Pagination bounty 03")).toBeVisible();
  await selectFilter(page, "Status", "In review");
  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, "Pagination bounty 04")).toBeVisible();
  await selectFilter(page, "Status", "Open");

  await selectFilter(page, "Team", "Alpha Team");
  await page.getByRole("button", { name: /^Web Development/ }).click();
  await page.getByRole("spinbutton", { name: "Minimum reward" }).fill("0.2");
  await page.getByRole("spinbutton", { name: "Maximum reward" }).fill("0.5");
  await page.getByLabel("Deadline (on or before)").fill("2026-10-07");
  await selectFilter(page, "Status", "Open");
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.getByPlaceholder("Search bounties...").last().fill("wallet alpha");
  await page.getByRole("tab", { name: /Namada/ }).click();

  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, "Pagination bounty 01")).toBeVisible();
  await expect(page).toHaveURL(/team=team-a/);
  await expect(page).toHaveURL(/min=0.2/);
  await expect(page).toHaveURL(/max=0.5/);
  await expect(page).toHaveURL(/due=2026-10-07/);
  await expect(page).toHaveURL(/status=open/);
  await expect(page).toHaveURL(/q=wallet\+alpha/);
  await expect(page).toHaveURL(/repo=namada/);
  await expect(page).toHaveURL(/category=Web\+Development/);
  expect(fixture.requestedPages).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await openFilters(page);
  await expect(page.getByRole("button", { name: "Sort by" })).toBeVisible();
  const sharedUrl = page.url();
  await page.goto(sharedUrl);
  await expect(cards(page)).toHaveCount(1);
  await openFilters(page);
  await expect(page.getByRole("button", { name: "Team", exact: true })).toContainText("Alpha Team");
  await expect(page.getByRole("button", { name: "Status", exact: true })).toContainText("Open");
  await expect(page.getByRole("spinbutton", { name: "Minimum reward" })).toHaveValue("0.2");

  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(cards(page)).toHaveCount(10);
  await expect(page).toHaveURL("http://127.0.0.1:3127/home");
});

test("sorts the full bounty set by reward and deadline", async ({ page }) => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    ...bounty(index + 1),
    title: `Pagination bounty ${String(index + 1).padStart(2, "0")}`,
    bountyAmount: 12 - index,
    dateCreated: new Date(Date.UTC(2026, 8, index + 1, 12)).toISOString(),
    timeToComplete: new Date(Date.UTC(2026, 9, 20 - index)).toISOString(),
  }));
  await openBoard(page, rows.length, { rows });

  await selectFilter(page, "Sort by", "Highest reward");
  await expect(cards(page).first()).toHaveText("Pagination bounty 01");
  await expect(page).toHaveURL(/sort=highest_reward/);

  await selectFilter(page, "Sort by", "Soonest deadline");
  await expect(cards(page).first()).toHaveText("Pagination bounty 12");
  await expect(page).toHaveURL(/sort=soonest_deadline/);
});

test("paginates results and keeps the selected page valid after a list refresh", async ({ page }, testInfo) => {
  const total = 25;
  const fixture = await openBoard(page, total);
  await expect(cards(page)).toHaveCount(10);
  await expect(nextPage(page)).toBeEnabled();

  await nextPage(page).click();
  await expect(cards(page)).toHaveCount(10);
  await expect(card(page, "Pagination bounty 11")).toBeVisible();
  await expect(card(page, "Pagination bounty 01")).toHaveCount(0);
  await previousPage(page).click();
  await expect(card(page, "Pagination bounty 01")).toBeVisible();

  // Visibility changes still reset the authorized list. Assignment events
  // now patch one bounty and intentionally preserve already loaded pages.
  fixture.send("team_bounties_privacy_changed", { teamId: "fixture-team" });
  await expect(cards(page)).toHaveCount(10);
  await expect(card(page, "Pagination bounty 01")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("after-refresh.png") });

  await nextPage(page).click();
  await expect(cards(page)).toHaveCount(10);
  if (total > 20) {
    await nextPage(page).click();
    await expect(cards(page)).toHaveCount(total - 20);
  }
  await expect(nextPage(page)).toBeDisabled();
  expect(fixture.requestedPages).toEqual(
    total === 20 ? [2, 1, 2] : [2, 1, 2, 3],
  );
  await page.screenshot({
    path: testInfo.outputPath("all-bounties.png"),
    fullPage: true,
  });
});

for (const total of [0, 5, 10]) {
  test(`${total} results show no further page when the list is complete`, async ({ page }) => {
    const fixture = await openBoard(page, total);
    await expect(cards(page)).toHaveCount(total);
    if (total === 0) {
      await expect(page.getByText("No bounties found.")).toBeVisible();
      await expect(nextPage(page)).toHaveCount(0);
    } else {
      await expect(nextPage(page)).toBeDisabled();
    }
    expect(fixture.requestedPages).toEqual([]);
  });
}

test("a live insertion and overlapping API pages remain navigable without duplicate cards", async ({ page }) => {
  const fixture = await openBoard(page, 20);
  await expect(cards(page)).toHaveCount(10);

  const added = bounty(0);
  fixture.rows.unshift(added);
  fixture.send("new_bounties", added);
  await expect(cards(page)).toHaveCount(10);
  const seen = new Set(await cards(page).allTextContents());

  // The live insertion fills the first UI page before the next API page loads.
  await nextPage(page).click();
  await expect(cards(page)).toHaveCount(1);
  for (const title of await cards(page).allTextContents()) seen.add(title);

  // API page 2 overlaps the live insertion's shifted offset and is deduplicated.
  await nextPage(page).click();
  await expect(cards(page)).toHaveCount(10);
  for (const title of await cards(page).allTextContents()) seen.add(title);
  await nextPage(page).click();
  await expect(cards(page)).toHaveCount(1);
  for (const title of await cards(page).allTextContents()) seen.add(title);
  await expect(nextPage(page)).toBeDisabled();
  expect(seen.size).toBe(21);
  expect(fixture.requestedPages).toEqual([2, 3]);
});
