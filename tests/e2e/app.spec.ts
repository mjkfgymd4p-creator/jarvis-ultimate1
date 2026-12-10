import { expect, test } from "@playwright/test";

test("register, chat with a tool, reload history, logout", async ({ page }, testInfo) => {
  const email = `test-${testInfo.project.name}-${Date.now()}@example.com`;

  // Unauthenticated users are sent to the login page.
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);

  await page.getByRole("link", { name: "Jetzt registrieren" }).click();
  await page.getByLabel("Name").fill("Tony");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill("geheim-12345");
  await page.getByRole("button", { name: "Registrieren" }).click();

  await expect(page.getByRole("heading", { name: /Hallo Tony/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("01-start.png") });

  // A message that triggers the calculator tool.
  await page.getByLabel("Nachricht").fill("Was ist 12*7?");
  await page.getByLabel("Nachricht").press("Enter");

  const answer = page.getByTestId("assistant-message").last();
  await expect(answer).toContainText("Das Ergebnis ist 84");
  await expect(answer.getByTestId("tool-badge")).toContainText("Rechner");
  await expect(page).toHaveURL(/\?c=[0-9a-f-]{36}$/);
  await page.screenshot({ path: testInfo.outputPath("02-chat.png") });

  // Follow-up in the same conversation.
  await page.getByLabel("Nachricht").fill("Danke dir");
  await page.getByRole("button", { name: "Senden" }).click();
  await expect(page.getByTestId("assistant-message").last()).toContainText("Du hast geschrieben: „Danke dir“");

  // History survives a reload and shows in the sidebar.
  await page.reload();
  await expect(page.getByTestId("assistant-message")).toHaveCount(2);
  await expect(page.getByTestId("assistant-message").first()).toContainText("Das Ergebnis ist 84");
  await expect(page.getByTestId("conversation-list")).toContainText("Was ist 12*7?", {
    // The sidebar is off-canvas on mobile, so check presence, not visibility.
    timeout: 10_000,
  });

  // New conversation starts empty.
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Hallo Tony/ })).toBeVisible();

  // Logout (open the menu first on small screens).
  const menu = page.getByRole("button", { name: "Menü öffnen" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // Logging back in works.
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill("geheim-12345");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: /Hallo Tony/ })).toBeVisible();
});

test("API rejects unauthenticated chat requests", async ({ request }) => {
  const res = await request.post("/api/chat", { data: { message: "Hi" } });
  expect(res.status()).toBe(401);
});

test("PWA manifest and service worker are served", async ({ request }) => {
  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBeTruthy();
  expect((await manifest.json()).short_name).toBe("Jarvis");
  const sw = await request.get("/sw.js");
  expect(sw.ok()).toBeTruthy();
  expect(sw.headers()["cache-control"]).toContain("no-cache");
});
