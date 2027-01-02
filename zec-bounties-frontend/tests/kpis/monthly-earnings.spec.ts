import { expect, test } from "@playwright/test";
import { admin, Backend } from "../status-sync/fixtures";

test("the earnings chart groups payments by calendar month", async ({ page }) => {
  await new Backend().attach(page, admin);
  const contributors = [
    { id: "cedar", name: "Cedar", completed: 3, submitted: 3, totalEarned: 1.6 },
    { id: "river", name: "River", completed: 1, submitted: 1, totalEarned: 0.4 },
  ];
  const earnings = [
    { month: "2026-08", totalPaid: 0.75, average: 0.75, median: 0.75, uniqueEarners: 1 },
    { month: "2026-09", totalPaid: 1.25, average: 0.625, median: 0.625, uniqueEarners: 2 },
  ];
  const monthlyRows = new Map([
    ["all", earnings],
    ["90d", earnings.slice(1)],
    ["30d", []],
  ]);
  await page.route("**/api/kpis/top-contributors?*", route =>
    route.fulfill({ json: contributors }),
  );
  await page.route("**/api/kpis/average-earnings-over-time?*", route => {
    const range = new URL(route.request().url()).searchParams.get("timeRange") ?? "all";
    return route.fulfill({ json: monthlyRows.get(range) });
  });

  await page.goto("/kpis");
  await page.getByRole("button", { name: "Admin", exact: true }).click();
  await page.locator("select")
    .filter({ has: page.locator('option[value="earned"]') })
    .selectOption("earned");

  const chart = page.locator(".recharts-wrapper");
  const ticks = chart.locator(".recharts-xAxis .recharts-cartesian-axis-tick-value");
  await expect(ticks).toHaveText(["2026-08", "2026-09"]);
  const bars = chart.locator(".recharts-bar-rectangles").first().locator("path.recharts-rectangle");
  await bars.last().hover();
  const items = chart.locator(".recharts-tooltip-item");
  await expect(items.filter({ hasText: "ZEC paid this month" })).toHaveText(/:\s*1\.25$/);
  await expect(items.filter({ hasText: "Cumulative ZEC paid" })).toHaveText(/:\s*2$/);

  const range = page.locator('[data-slot="select-trigger"]').first();
  await range.click();
  await page.getByRole("option", { name: "Last 90 Days" }).click();
  await expect(ticks).toHaveText(["2026-09"]);
  await bars.first().hover();
  await expect(items.filter({ hasText: "Cumulative ZEC paid" })).toHaveText(/:\s*1\.25$/);

  await range.click();
  await page.getByRole("option", { name: "Last 30 Days" }).click();
  await expect(ticks).toHaveCount(0);
});
