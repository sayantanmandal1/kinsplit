import { test, expect, type Page } from "@playwright/test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

const password = "E2E-only-password-for-testing-42";
async function register(page: Page, name: string) {
  const octets = randomBytes(2), ip = `198.18.${octets[0]}.${octets[1]}`;
  await page.route("**/api/**", route => {
    const stamp = String(Date.now());
    const signature = createHmac("sha256", process.env.E2E_PROXY_SHARED_SECRET!).update(`${stamp}:${ip}`).digest("hex");
    return route.continue({ headers: { ...route.request().headers(), "x-ks-client-ip": ip, "x-ks-timestamp": stamp, "x-ks-signature": signature } });
  });
  const email = `e2e-${randomUUID()}@example.com`;
  await page.goto("/");
  await page.getByRole("button", { name: /Create an account/ }).click();
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(/verification/i);
  const mail = await page.request.get(`http://127.0.0.1:3102/?email=${encodeURIComponent(email)}`);
  const messages = await mail.json() as { text: string }[];
  const link = messages.at(-1)?.text.match(/http:\/\/127\.0\.0\.1:4173\/\?verify=[A-Za-z0-9_-]+/)?.[0];
  expect(link).toBeTruthy();
  await page.goto(link!);
  await page.getByRole("button", { name: "Verify my email" }).click();
  await expect(page.getByRole("status")).toContainText(/verified/i);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Create your first trip" })).toBeVisible();
  return email;
}
async function createTrip(page: Page) {
  await page.getByRole("button", { name: "Create your first trip" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Trip name").fill("Bali E2E");
  await dialog.getByLabel("People in your family").fill("4");
  await dialog.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Bali E2E/ })).toBeVisible();
}

test("real account, weighted expense, advance, reports, correction, archive and deletion", async ({ page }, testInfo) => {
  await register(page, "San");
  await createTrip(page);
  for (const [name, size, email] of [["Family B", "2", "b@example.com"], ["Family C", "5", "c@example.com"]]) {
    await page.getByRole("button", { name: "Families", exact: true }).click();
    await page.getByRole("button", { name: /Add family/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Family / display name").fill(name!);
    await dialog.getByLabel("People represented").fill(size!);
    await dialog.getByLabel("Email (recommended)").fill(email!);
    await dialog.getByRole("button", { name: "Add family", exact: true }).click();
    await expect(dialog.getByLabel("Invitation link")).toHaveValue(/invite=/);
    await dialog.getByRole("button", { name: "Close dialog" }).click();
  }
  await page.getByRole("button", { name: "Add expense", exact: true }).first().click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("What was it for?").fill("Flights");
  await dialog.getByLabel("Amount in INR").fill("10000");
  await dialog.getByLabel("Family C weight").fill("3");
  await expect(dialog.locator(".preview-note")).toContainText("10,000");
  await expect(dialog.locator(".split-row").filter({ has: page.getByLabel("Family C weight") })).toContainText("3,333.33");
  await dialog.getByRole("button", { name: "Add expense", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: /Record transfer/ }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Description", { exact: true }).fill("B advance");
  await dialog.getByRole("combobox", { name: "From", exact: true }).selectOption({ label: "Family B" });
  await dialog.getByRole("combobox", { name: "To", exact: true }).selectOption({ label: "San" });
  await dialog.getByLabel("Amount in INR").fill("200000");
  await dialog.getByRole("button", { name: "Record transfer", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const totals = page.getByRole("region", { name: "Trip totals" });
  await expect(totals.locator("article").filter({ hasText: "Total trip expenses" })).toContainText("10,000");
  await expect(totals.locator("article").filter({ hasText: "You owe" })).toContainText("1,94,444.45");
  await page.reload();
  await expect(totals).toContainText("1,94,444.45");
  await page.screenshot({ path: testInfo.outputPath("ledger-desktop.png"), fullPage: true });
  for (const format of ["xlsx", "pdf", "docx"]) {
    const download = page.waitForEvent("download");
    await page.getByLabel("Export report").selectOption(format);
    const file = await download;
    expect(await file.failure()).toBeNull();
    expect(file.suggestedFilename()).toMatch(/KinSplit-report\.(xlsx|pdf|docx)/);
  }
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const flights = page.locator("details.entry").filter({ hasText: "Flights" });
  await flights.locator("summary").click();
  await flights.getByRole("button", { name: "Record refund", exact: true }).click();
  await flights.getByLabel("Amount in INR").fill("1000");
  await flights.locator("form").getByRole("button", { name: "Record refund", exact: true }).click();
  await expect(totals.locator("article").filter({ hasText: "Total trip expenses" })).toContainText("9,000");
  await page.getByRole("button", { name: "Insights", exact: true }).click();
  await page.getByRole("button", { name: "Archive trip", exact: true }).click();
  await expect(page.getByRole("button", { name: "Add expense", exact: true }).first()).toBeDisabled();
  await page.getByRole("button", { name: "Reopen trip", exact: true }).click();
  await page.getByRole("button", { name: "Support the developer", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("msayantan05@okicici");
  await expect(page.getByRole("button", { name: "Pay with UPI" })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Account & privacy" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Current password").fill(password);
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Permanently delete my account" }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("phone layout, dark mode and reduced-motion scrolling preserve navigation and focus", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: /Explore a sample trip/ }).click();
  await expect(page.getByRole("heading", { name: /Bali/ }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("phone-web-dark.png"), fullPage: true });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.getByRole("button", { name: "Open navigation" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).toBe("hidden");
  await dialog.getByRole("button", { name: "A little help" }).click();
  await expect(page.getByRole("heading", { name: "A little clarity." })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeFocused();
});

test("public privacy and one-use email deletion work without an installed app", async ({ page }) => {
  const email = await register(page, "Privacy tester");
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "Privacy policy" })).toBeVisible();
  await expect(page.getByText("Configured data processing region:", { exact: false })).toBeVisible();
  await page.goto("/delete-account");
  await page.getByLabel("Your account email").fill(email);
  await page.getByRole("button", { name: "Email a deletion link" }).click();
  await expect(page.getByRole("status")).toContainText("If an account exists");
  const messages = await (await page.request.get(`http://127.0.0.1:3102/?email=${encodeURIComponent(email)}`)).json() as { text: string }[];
  const link = messages.at(-1)?.text.match(/http:\/\/127\.0\.0\.1:4173\/delete-account#delete=[A-Za-z0-9_-]+/)?.[0];
  expect(link).toBeTruthy();
  await page.goto(link!);
  await page.getByLabel("Type DELETE to permanently delete your account").fill("DELETE");
  await page.getByRole("button", { name: "Permanently delete my account" }).click();
  await expect(page.getByRole("status")).toContainText("Your account has been deleted");
  await page.goto(link!);
  await page.getByLabel("Type DELETE to permanently delete your account").fill("DELETE");
  await page.getByRole("button", { name: "Permanently delete my account" }).click();
  await expect(page.getByRole("alert")).toContainText("invalid or expired");
});

test("two browsers join by verified email and only the recipient confirms an advance", async ({ browser, page }) => {
  const guestContext = await browser.newContext();
  try {
    const guest = await guestContext.newPage();
    const email = await register(guest, "Guest");
    await register(page, "Owner");
    await createTrip(page);
    await page.getByRole("button", { name: "Families", exact: true }).click();
    await page.getByRole("button", { name: "Add family", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Family / display name").fill("Guest family");
    await dialog.getByLabel("People represented").fill("2");
    await dialog.getByLabel("Email (recommended)").fill(email);
    await dialog.getByRole("button", { name: "Add family", exact: true }).click();
    await expect(dialog.getByLabel("Invitation link")).toHaveValue(/invite=/);
    await dialog.getByRole("button", { name: "Close dialog" }).click();
    await guest.reload();
    await guest.getByRole("button", { name: "Join trip", exact: true }).click();
    await expect(guest.getByRole("heading", { name: /Bali E2E/ })).toBeVisible();
    await expect(guest.getByRole("button", { name: "Invite people", exact: true })).toHaveCount(0);
    await guest.getByRole("button", { name: "Record transfer", exact: true }).click();
    const transfer = guest.getByRole("dialog");
    await transfer.getByLabel("Description", { exact: true }).fill("Guest advance");
    await transfer.getByRole("combobox", { name: "From", exact: true }).selectOption({ label: "Guest family" });
    await transfer.getByRole("combobox", { name: "To", exact: true }).selectOption({ label: "Owner" });
    await transfer.getByLabel("Amount in INR").fill("300");
    await transfer.getByRole("button", { name: "Record transfer", exact: true }).click();
    await expect(guest.getByRole("dialog")).toHaveCount(0);
    await expect(guest.locator("details.entry").filter({ hasText: "Guest advance" })).toContainText("Awaiting receipt");
    await page.reload();
    const pending = page.locator("details.entry").filter({ hasText: "Guest advance" });
    await pending.locator("summary").click();
    await pending.getByRole("button", { name: "Confirm receipt" }).click();
    await expect(pending).not.toContainText("Awaiting receipt");
    const totals = page.getByRole("region", { name: "Trip totals" });
    await expect(totals.locator("article").filter({ hasText: "Advance money" }).locator("strong")).toHaveText("₹300.00");
    await expect(totals.locator("article").filter({ hasText: "Total trip expenses" }).locator("strong")).toHaveText("₹0.00");
  } finally { await guestContext.close(); }
});
