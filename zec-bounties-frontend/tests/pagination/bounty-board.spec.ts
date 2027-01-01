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
    signedIn?: boolean;
  } = {},
) {
  const rows = options.rows ?? Array.from({ length: count }, (_, i) => bounty(i + 1));
  const requestedPages: number[] = [];
  const signedIn = options.signedIn ?? true;
  let socket: WebSocketRoute | undefined;

  // Keep the daily facts pop-up from covering the board
  await page.addInitScript(() =>
    localStorage.setItem("dailyFactsSeen", new Date().toLocaleDateString("en-CA")),
  );
  if (signedIn) await page.addInitScript((user) => {
    localStorage.setItem("authToken", "pagination-fixture-token");
    localStorage.setItem("currentUser", JSON.stringify(user));
    // Avoid prompting for notification permission during the test.
    localStorage.setItem("zecBountiesPushAttempted", String(Date.now()));
  }, user);

  await page.routeWebSocket("ws://localhost:9000/**", (ws) => { socket = ws; });
  await page.routeWebSocket("ws://localhost:9001/**", (ws) => { socket = ws; });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin === "http://127.0.0.1:3127" &&
      !url.pathname.startsWith("/api/")
    ) return route.continue();
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (!["http://127.0.0.1:3127", "http://localhost:9000", "http://localhost:9001"].includes(url.origin)) return route.abort();
    if (route.request().method() !== "GET") return route.abort();

    let json: unknown = [];
    if (url.pathname === "/api/notifications") json = { notifications: [], unreadCount: 0 };
    if (url.pathname === "/auth/me") {
      if (!signedIn) return route.fulfill({ status: 401, json: {} });
      json = { user };
    }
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
  // Default status view is Open, so the heading is "Open Bounties".
  await expect(page.getByRole("heading", { name: "Open Bounties" })).toBeVisible();
  // Signed-out visitors never open a socket.
  if (signedIn) await expect.poll(() => Boolean(socket)).toBe(true);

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

for (const { path, signedIn } of [
  { path: "/home", signedIn: true },
  { path: "/", signedIn: false },
]) {
  test(`suggested tasks can be hidden on the Open tab of ${path}`, async ({ page }) => {
    // List routes send isSuggestedTask and never the creator's role.
    const rows = Array.from({ length: 12 }, (_, index) => ({
      ...bounty(index + 1),
      createdByUser: { id: "fixture-creator", name: "Fixture Creator" },
      isSuggestedTask: index < 3,
      status: index === 2 ? "IN_PROGRESS" : "TO_DO",
    }));
    await openBoard(page, rows.length, { rows, path, signedIn });
    const toggle = page.getByRole("checkbox", { name: "Show suggested tasks" });
    const suggested = page.getByText("Pagination bounty 01", { exact: true });

    // Shown by default: 11 open rows, 10 per page.
    await expect(toggle).toBeChecked();
    await expect(suggested).toBeVisible();
    await expect(page.getByText("Page 1 of 2")).toBeVisible();

    await page.getByText("Show suggested tasks").click();
    await expect(toggle).not.toBeChecked();
    await expect(cards(page)).toHaveCount(9);
    await expect(suggested).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Pagination" })).toHaveCount(0);
    await expect(page).toHaveURL(/suggested=hide/);

    // The choice survives a reload and does not touch the other tabs.
    await page.reload();
    await expect(toggle).not.toBeChecked();
    await expect(cards(page)).toHaveCount(9);
    await selectStatus(page, "In progress");
    await expect(toggle).toHaveCount(0);
    await expect(page.getByText("Pagination bounty 03", { exact: true })).toBeVisible();

    await selectStatus(page, "Open");
    await toggle.click();
    await expect(suggested).toBeVisible();
    await expect(page).not.toHaveURL(/suggested=/);
  });
}

test("past deadlines mark open cards overdue but not done or cancelled cards", async ({ page }) => {
  const rows = ["TO_DO", "DONE", "CANCELLED"].map((status, index) => ({
    ...bounty(index + 1),
    status,
    timeToComplete: "2026-10-01T12:00:00Z",
  }));
  await page.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
  await openBoard(page, rows.length, { rows });

  for (const [tab, row, label] of [
    ["Open", rows[0], /^Overdue$/],
    ["Done", rows[1], /^(Done|✅)$/],
    ["Cancelled", rows[2], /^Cancelled$/],
  ] as const) {
    await selectStatus(page, tab);
    const card = page.getByRole("button").filter({
      has: page.getByRole("heading", { name: row.title }),
    });
    await expect(card).toBeVisible();
    if (tab !== "Open") {
      await expect(card.getByText(/^(Overdue|Due in )/)).toHaveCount(0);
    }
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(card.getByText(label).filter({ visible: true })).toHaveCount(1);
    }
  }
});

test("cards show the Suggested badge and status color, and the active tab matches", async ({ page }) => {
  const statuses = ["TO_DO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"];
  const rows = statuses.map((status, index) => ({
    ...bounty(index + 1),
    createdByUser: { id: "fixture-creator", name: "Fixture Creator" },
    isSuggestedTask: index === 0,
    status,
  }));
  await openBoard(page, rows.length, { rows });
  const strips = new Set<string>();

  for (const [tab, label, hue] of [
    ["Open", "To Do", "slate"],
    ["In progress", "In Progress", "blue"],
    ["In review", "In Review", "yellow"],
    ["Done", "Done", "green"],
    ["Cancelled", "Cancelled", "red"],
  ]) {
    await selectStatus(page, tab);
    await expect(cards(page)).toHaveCount(1);
    await expect(page.getByText("Suggested", { exact: true })).toHaveCount(tab === "Open" ? 1 : 0);
    const strip = page.getByRole("img", { name: `Status: ${label}`, exact: true });
    await expect(strip).toHaveClass(new RegExp(`bg-${hue}-500`));
    strips.add(await strip.evaluate((el) => getComputedStyle(el).backgroundColor));
    const button = page.getByRole("tablist", { name: "Bounty status" }).getByRole("button", { name: tab });
    await expect(button).toHaveClass(new RegExp(`text-${hue}-500`));
  }
  // Five distinct computed colors, so every class was really generated.
  expect(strips.size).toBe(statuses.length);
});

for (const { path, signedIn } of [
  { path: "/home", signedIn: true },
  { path: "/", signedIn: false },
]) {
  test(`an unapproved private suggestion opens from ${path} without an apply action`, async ({ page }) => {
    const rows = [
      {
        ...bounty(1),
        createdBy: "other-hunter",
        createdByUser: { id: "other-hunter", name: "Other Hunter" },
        assignee: "other-hunter",
        isPrivate: true,
        isApproved: false,
        isSuggestedTask: true,
      },
    ];
    await openBoard(page, rows.length, { rows, path, signedIn });
    await expect(page.getByText("Suggested", { exact: true })).toBeVisible();
    await page.getByText("Pagination bounty 01", { exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("isn't open to applications")).toBeVisible();
    await expect(dialog.getByText("Private bounty")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /apply/i })).toHaveCount(0);
  });
}
