import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const fixtures = path.join(process.cwd(), "tests", "e2e", "fixtures");

async function register(page: Page, name: string, tag: string) {
  const heading = page.getByRole("heading", { name: new RegExp(`Hallo ${name}`) });
  // Sign-ups are rate limited (a few per 10 s), so retry once after a pause.
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.goto("/register");
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("E-Mail").fill(`${tag}-${Date.now()}@example.com`);
    await page.getByLabel("Passwort").fill("geheim-12345");
    await page.getByRole("button", { name: "Registrieren" }).click();
    const ok = await heading
      .waitFor({ timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    if (ok) return;
    await page.waitForTimeout(10_000);
  }
  await expect(heading).toBeVisible();
}

async function ask(page: Page, text: string) {
  await page.getByLabel("Nachricht").fill(text);
  await page.getByLabel("Nachricht").press("Enter");
}

async function openOrganizer(page: Page) {
  const mobile = page.getByRole("button", { name: "Aufgaben und Notizen" });
  if (await mobile.isVisible()) await mobile.click();
  else await page.getByRole("button", { name: "📋 Aufgaben" }).click();
  await expect(page.getByRole("dialog", { name: "Organizer" })).toBeVisible();
}

test("memory is saved, used in a new chat and can be deleted", async ({ page }, testInfo) => {
  await register(page, "Pepper", `mem-${testInfo.project.name}`);
  await ask(page, "Merk dir: Ich trinke Kaffee schwarz.");
  const answer = page.getByTestId("assistant-message").last();
  await expect(answer).toContainText("ich habe mir gemerkt: Ich trinke Kaffee schwarz.");
  await expect(answer.getByTestId("tool-badge")).toContainText("Gemerkt");

  // A new conversation knows it (sent as context).
  await page.goto("/");
  await ask(page, "Was weißt du über mich?");
  await expect(page.getByTestId("assistant-message").last()).toContainText("Kaffee schwarz");

  // The memory panel shows it and can delete it.
  await openOrganizer(page);
  await page.getByRole("tab", { name: /Gedächtnis/ }).click();
  await expect(page.getByTestId("organizer-list")).toContainText("Ich trinke Kaffee schwarz.");
  await page.screenshot({ path: testInfo.outputPath("memory.png") });
  await page.getByRole("button", { name: "Vergessen" }).click();
  await expect(page.getByTestId("organizer-list")).toContainText("Noch nichts gespeichert.");
});

test("reminders: created by chat, listed, and alert when due", async ({ page }, testInfo) => {
  await register(page, "Happy", `rem-${testInfo.project.name}`);
  await ask(page, "Erinnere mich: Zahnarzt anrufen");
  await expect(page.getByTestId("assistant-message").last()).toContainText(
    "ich erinnere dich an „Zahnarzt anrufen“",
  );

  // The mock schedules it 2 s ahead; the in-app alert appears.
  const alert = page.getByTestId("reminder-alert");
  await expect(alert).toContainText("Zahnarzt anrufen", { timeout: 45_000 });
  await page.screenshot({ path: testInfo.outputPath("reminder-alert.png") });
  await alert.getByRole("button", { name: "Erledigt" }).click();
  await expect(alert).toHaveCount(0);

  // Add a to-do by hand and tick it off.
  await openOrganizer(page);
  await page.getByLabel("Neuer Eintrag").fill("Milch kaufen");
  await page.getByRole("button", { name: "Hinzufügen" }).click();
  const item = page.getByTestId("organizer-item").filter({ hasText: "Milch kaufen" });
  await expect(item).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("organizer.png") });
  await item.getByRole("checkbox").check();
  await expect(page.getByTestId("organizer-item").filter({ hasText: "Milch kaufen" })).toHaveCount(0);
});

test("files and images can be attached and stay in the history", async ({ page }, testInfo) => {
  await register(page, "Rhodey", `file-${testInfo.project.name}`);
  await page
    .getByTestId("file-input")
    .setInputFiles([path.join(fixtures, "bild.png"), path.join(fixtures, "notiz.txt")]);
  const pending = page.getByTestId("pending-files").getByTestId("file-chip");
  await expect(pending).toHaveCount(2);
  await expect(pending.filter({ hasText: "Bereit" })).toHaveCount(2);

  await page.getByLabel("Nachricht").fill("Was ist das?");
  await page.getByRole("button", { name: "Senden" }).click();
  await expect(page.getByTestId("assistant-message").last()).toContainText(
    "Ich sehe ein Bild und das Dokument „notiz.txt“",
  );
  await page.screenshot({ path: testInfo.outputPath("files.png") });

  await page.reload();
  const userMsg = page.getByTestId("user-message").first();
  await expect(userMsg.locator("img")).toHaveCount(1);
  await expect(userMsg).toContainText("notiz.txt");
  await expect(userMsg).toContainText("Was ist das?");
});

test("voice mode opens and closes", async ({ page }, testInfo) => {
  // Headless Chromium has no speech recognition; provide a stub that "hears" one sentence.
  await page.addInitScript(() => {
    class FakeRecognition {
      lang = "de-DE";
      interimResults = false;
      continuous = false;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      static calls = 0;
      start() {
        FakeRecognition.calls++;
        const first = FakeRecognition.calls === 1;
        setTimeout(() => {
          if (first) {
            const result = Object.assign([{ transcript: "Was ist 6*7?" }], { isFinal: true });
            this.onresult?.({ results: [result] });
          }
          if (first) this.onend?.();
        }, 300);
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    const w = window as unknown as { SpeechRecognition: unknown; webkitSpeechRecognition: unknown };
    w.SpeechRecognition = FakeRecognition;
    w.webkitSpeechRecognition = FakeRecognition;
    window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => {
      setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 50);
    };
  });
  await register(page, "Friday", `voice-${testInfo.project.name}`);
  await page.getByRole("button", { name: "Sprachmodus starten" }).click();
  const overlay = page.getByTestId("voice-mode");
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("Was ist 6*7?");
  await expect(overlay).toContainText("Das Ergebnis ist 42", { timeout: 15_000 });
  await page.screenshot({ path: testInfo.outputPath("voice.png") });
  await overlay.getByRole("button", { name: "Beenden" }).click();
  await expect(overlay).toHaveCount(0);
  await expect(page.getByTestId("assistant-message").last()).toContainText("Das Ergebnis ist 42");
});
