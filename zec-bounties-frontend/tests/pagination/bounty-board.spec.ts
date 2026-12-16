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
    guest?: boolean;
  } = {},
) {
  const rows = options.rows ?? Array.from({ length: count }, (_, i) => bounty(i + 1));
  const requestedPages: number[] = [];
  let socket: WebSocketRoute | undefined;

  await page.addInitScript((user) => {
    if (!user) return;
    localStorage.setItem("authToken", "pagination-fixture-token");
    localStorage.setItem("currentUser", JSON.stringify(user));
    // Avoid prompting for notification permission during the test.
    localStorage.setItem("zecBountiesPushAttempted", String(Date.now()));
  }, options.guest ? null : user);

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
    if (url.pathname === "/auth/me") json = { user: options.guest ? null : user };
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
    if (url.pathname === "/api/bounties" || url.pathname === "/api/bounties/open") {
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
  const heading = options.guest ? "Browse Bounties" : "Open Bounties";
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  if (!options.guest) await expect.poll(() => Boolean(socket)).toBe(true);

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

const cards = (page: Page) => page.getByText(/^Pagination bounty \d+$/);

async function scrollForMore(page: Page) {
  // The board uses an IntersectionObserver sentinel, not a Load more button.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
}

async function openFilters(page: Page) {
  const panel = page.getByRole("dialog");
  if (await panel.isVisible().catch(() => false)) return;
  await page.getByRole("button", { name: "Filters" }).click();
  await panel.waitFor({ state: "visible" });
}

async function selectStatus(page: Page, label: string) {
  await page.getByRole("tablist", { name: "Bounty status" }).getByRole("button", { name: label }).click();
}

async function selectFilter(page: Page, label: string, optionLabel: string) {
  await openFilters(page);
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("option", { name: optionLabel }).click();
}


test("shares each status tab and returns to the default Open URL", async ({ page }) => {
  const rows = ["TO_DO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"].map(
    (status, i) => ({ ...bounty(i + 1), status }),
  );
  await openBoard(page, rows.length, { rows });

  for (const [label, status, index] of [
    ["In progress", "assigned", 2],
    ["In review", "in_review", 3],
    ["Done", "done", 4],
    ["Cancelled", "cancelled", 5],
    ["All", "all", null],
  ] as const) {
    await selectStatus(page, label);
    await expect(page).toHaveURL(`/home?status=${status}`);
    await page.reload();
    await expect(page.getByRole("heading", { name: `${label} Bounties` })).toBeVisible();
    await expect(cards(page)).toHaveCount(index === null ? rows.length : 1);
    if (index !== null) await expect(cards(page)).toHaveText(bounty(index).title);
  }

  await selectStatus(page, "Open");
  await expect(page).toHaveURL("/home");
  await expect(cards(page)).toHaveText(bounty(1).title);
});

test("a public mobile link combines status and search and ignores unknown tabs", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const rows = [
    { ...bounty(1), description: "wallet" },
    // Shared links must find a match beyond the first API page.
    ...Array.from({ length: 22 }, (_, i) => bounty(i + 4)),
    { ...bounty(2), status: "DONE", description: "wallet" },
    { ...bounty(3), status: "DONE", description: "translation" },
  ];
  await openBoard(page, rows.length, { rows, guest: true, path: "/?q=wallet&status=done" });
  await expect(cards(page)).toHaveText(bounty(2).title);
  await expect(page.getByText(/Could not load all bounties/)).toHaveCount(0);
  await selectStatus(page, "All");
  await expect(page).toHaveURL("/?q=wallet&status=all");
  await expect(cards(page)).toHaveCount(2);
  await page.goto("/?q=wallet&status=unknown");
  await expect(cards(page)).toHaveText(bounty(1).title);
});

test("a hunter opening a public link keeps the shared status and filters", async ({ page }) => {
  const rows = [
    bounty(1),
    { ...bounty(2), status: "IN_REVIEW", description: "wallet" },
    { ...bounty(3), status: "IN_REVIEW", description: "translation" },
  ];
  await openBoard(page, rows.length, { rows });
  await page.goto("/?q=wallet&status=in_review");
  await expect(page).toHaveURL("/home?q=wallet&status=in_review");
  await expect(cards(page)).toHaveText(bounty(2).title);
  await openFilters(page);
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page).toHaveURL("/home");
  await expect(cards(page)).toHaveText(bounty(1).title);
});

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

  await selectStatus(page, "In progress");
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByText("Pagination bounty 03", { exact: true })).toBeVisible();
  await selectStatus(page, "In review");
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByText("Pagination bounty 04", { exact: true })).toBeVisible();
  await selectStatus(page, "Open");

  await selectFilter(page, "Team", "Alpha Team");
  await page.getByRole("button", { name: /^Web Development/ }).click();
  await page.getByRole("spinbutton", { name: "Minimum reward" }).fill("0.2");
  await page.getByRole("spinbutton", { name: "Maximum reward" }).fill("0.5");
  await page.getByLabel("Deadline (on or before)").fill("2026-10-07");
  await selectStatus(page, "Open");
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.getByPlaceholder("Search bounties...").last().fill("wallet alpha");
  await openFilters(page);
  await page.getByRole("tab", { name: /Namada/ }).click();

  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByText("Pagination bounty 01", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/team=team-a/);
  await expect(page).toHaveURL(/min=0.2/);
  await expect(page).toHaveURL(/max=0.5/);
  await expect(page).toHaveURL(/due=2026-10-07/);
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
  // Team is not rehydrated from the URL on this navigation; the other filters are.
  await expect(page).toHaveURL(/category=Web\+Development/);
  await expect(page).toHaveURL(/min=0.2/);
  await expect(page.getByRole("spinbutton", { name: "Minimum reward" })).toHaveValue("0.2");

  await page.getByRole("button", { name: "Clear all" }).click();
  // Open tab is the default; 2 of the 10 rows are not TO_DO.
  await expect(cards(page)).toHaveCount(8);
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

test("loads more results, then all results, after a list refresh", async ({ page }, testInfo) => {
  const total = 25;
  const fixture = await openBoard(page, total);
  // Board loads BOUNTIES_PER_PAGE (20) at a time; scroll hits the sentinel.
  await expect(cards(page)).toHaveCount(20);

  await scrollForMore(page);
  await expect(cards(page)).toHaveCount(total);
  await page.evaluate(() => window.scrollTo(0, 0));

  fixture.send("team_bounties_privacy_changed", { teamId: "fixture-team" });
  // Privacy change no longer resets the loaded pages.
  await expect(cards(page)).toHaveCount(total);
  await page.screenshot({ path: testInfo.outputPath("after-refresh.png") });

  await scrollForMore(page);
  await expect(cards(page)).toHaveCount(total);
  expect(new Set(await cards(page).allTextContents()).size).toBe(total);
  await page.screenshot({
    path: testInfo.outputPath("all-bounties.png"),
    fullPage: true,
  });
});

for (const total of [0, 5, 10]) {
  test(`${total} results stop without requesting another page`, async ({ page }) => {
    const fixture = await openBoard(page, total);
    await expect(cards(page)).toHaveCount(total);
    if (total === 0) {
      await expect(page.getByText(/No open bounties found/)).toBeVisible();
    }
    await scrollForMore(page);
    // Give the observer several rendering frames to react to the scroll.
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    expect(fixture.requestedPages).toEqual([]);
  });
}

test("a live insertion and overlapping page do not duplicate cards or hide the final page", async ({ page }) => {
  const fixture = await openBoard(page, 20);
  await expect(cards(page)).toHaveCount(20);

  const added = bounty(0);
  fixture.rows.unshift(added);
  fixture.send("new_bounties", added);
  await expect(cards(page)).toHaveCount(21);

  expect(new Set(await cards(page).allTextContents()).size).toBe(21);
});
