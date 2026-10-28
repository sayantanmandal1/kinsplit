import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({
    status: route.request().url().endsWith("/config") ? 200 : 401,
    contentType: "application/json",
    body: JSON.stringify(route.request().url().endsWith("/config")
      ? { supportEnabled: false, playStoreUrl: null }
      : { message: "Sign in required." })
  }));
});

test("sample trip has a reachable exit and responsive layouts without horizontal overflow", async ({ page }) => {
  test.setTimeout(120000);
  for (const [width, height] of [[320, 568], [360, 640], [390, 844], [450, 800], [600, 800], [760, 1024], [768, 1024], [1024, 768], [1280, 720], [1440, 900], [1920, 1080], [844, 390]]) {
    await page.setViewportSize({ width: width!, height: height! });
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Explore a sample trip/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: /Create an account/ }).click();
    await expect(page.getByLabel("Display name")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `registration at ${width}x${height}`).toBe(true);
    await page.getByRole("button", { name: /Explore a sample trip/ }).click();
    const exit = page.locator(".topbar").getByRole("button", { name: "Exit demo" });
    await expect(exit).toBeInViewport();
    expect(await page.locator(".group-links").evaluate(element => !["auto", "scroll"].includes(getComputedStyle(element).overflowY))).toBe(true);
    for (const name of ["Overview", "Activity", "Families", "Insights"]) {
      await page.getByRole("button", { name, exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} at ${width}x${height}`).toBe(true);
    }
    await exit.click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(0);
  }
});

test("direct UPI support validates amounts and never claims verified payment", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Explore a sample trip/ }).click();
  await page.getByRole("button", { name: "Support the developer", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const session = await page.context().newCDPSession(page);
  await session.send("Page.enable");
  const navigation: string[] = [];
  session.on("Page.frameRequestedNavigation", event => navigation.push(event.url));
  await expect(dialog.getByText("msayantan05@okicici", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Payments are not enabled/)).toHaveCount(0);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => {
      if (value !== "msayantan05@okicici") throw new Error("Unexpected recipient.");
    } } });
  });
  await dialog.getByRole("button", { name: "Copy UPI ID" }).click();
  await expect(dialog.getByRole("status")).toContainText("UPI ID copied");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("Clipboard denied."); } } });
  });
  await dialog.getByRole("button", { name: "Copy UPI ID" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Select and copy the displayed ID manually");
  await dialog.getByLabel("Choose your support amount in INR").fill("0");
  await dialog.getByRole("button", { name: "Pay with UPI" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Choose an amount");
  await dialog.getByLabel("Choose your support amount in INR").fill("500.25");
  await dialog.getByRole("button", { name: "Pay with UPI" }).click();
  await expect(dialog.getByRole("status")).toContainText("KinSplit cannot confirm this payment");
  await expect.poll(() => navigation.find(url => url.startsWith("upi://pay?"))).toBeTruthy();
  const uri = new URL(navigation.find(url => url.startsWith("upi://pay?"))!);
  expect(Object.fromEntries(uri.searchParams)).toEqual({
    pa: "msayantan05@okicici", pn: "KinSplit developer", am: "500.25", cu: "INR", tn: "Optional support for KinSplit"
  });
  await expect(dialog.getByText(/tips never affect your trip balances/)).toBeVisible();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
});

test("enlarged text and small support dialogs retain accessible scrolling", async ({ page }) => {
  for (const [width, height] of [[320, 568], [600, 800], [1280, 720]]) {
    await page.setViewportSize({ width: width!, height: height! });
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Explore a sample trip/ })).toBeVisible();
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.getByRole("button", { name: /Explore a sample trip/ }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `enlarged demo at ${width}`).toBe(true);
    if (width! <= 760) {
      await page.getByRole("button", { name: "Open navigation" }).click();
    }
    await page.getByRole("button", { name: "Support the developer", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), `support at ${width}`).toBe(true);
    await dialog.getByRole("button", { name: "Pay with UPI" }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", { name: "Pay with UPI" })).toBeInViewport();
    await dialog.getByRole("button", { name: "Close dialog" }).click();
  }
});
