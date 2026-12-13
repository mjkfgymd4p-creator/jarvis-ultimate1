# Jarvis – dein persönlicher KI-Assistent

Jarvis ist ein KI-Assistent auf Basis von **Claude** (Anthropic). Er läuft als Web-App im Browser auf Handy, Tablet und PC und lässt sich als App installieren (PWA). Deine Gespräche werden in einer Datenbank gespeichert und über alle Geräte synchronisiert.

## Funktionen

- 💬 **Chat mit Claude** (`claude-opus-5-5`), Antworten werden live gestreamt, inklusive einsehbarem Gedankengang
- 🧠 **Gedächtnis**: Jarvis merkt sich, was dir wichtig ist (Name, Wohnort, Vorlieben …), über alle Gespräche hinweg. Einsehen und löschen unter *Gedächtnis*.
- 📎 **Dateien und Bilder**: Fotos, Screenshots, PDFs und Textdateien anhängen (Büroklammer, Einfügen oder Drag & Drop) und von Jarvis lesen, beschreiben oder zusammenfassen lassen
- ⏰ **Aufgaben, Notizen und Erinnerungen**: per Chat („Erinnere mich morgen um 9 an den Zahnarzt“) oder von Hand unter *Aufgaben*. Fällige Erinnerungen erscheinen als Hinweis mit Ton und, wenn erlaubt, als System-Benachrichtigung, solange Jarvis geöffnet ist.
- 🎙️ **Sprachmodus**: freihändig sprechen, Jarvis antwortet mit Stimme, Satz für Satz schon während die Antwort entsteht. Optional mit natürlicher ElevenLabs-Stimme.
- 🔎 **Websuche und Webseiten lesen**, mit Quellenangaben
- 🌦️ **Wetter** für jeden Ort, aktuell und bis zu 7 Tage Vorhersage (Open-Meteo, ohne zusätzlichen Schlüssel)
- 🧮 **Rechner** mit exakten Ergebnissen, auch mit Einheiten (z. B. `5 km to mi`)
- 🕐 **Datum und Uhrzeit** in jeder Zeitzone
- 👤 **Login** mit E-Mail und Passwort, Gespräche auf allen Geräten
- 📱 **Installierbar** als App (PWA), mit Offline-Seite und mobil optimiert
- 🎤 **Spracheingabe** und 🔊 **Vorlesen** (im Browser, z. B. Chrome, Edge und Safari)
- 🌗 Helles und dunkles Design, Gespräche umbenennen und löschen, Antwort stoppen, Text kopieren

## Online stellen (Vercel) – so ist Jarvis überall erreichbar

1. Auf [vercel.com](https://vercel.com) anmelden → **Add New → Project** → dieses GitHub-Repository importieren.
2. Im Projekt unter **Storage** (Marketplace) eine **Neon Postgres**-Datenbank anlegen und mit dem Projekt verbinden. `DATABASE_URL` wird dabei automatisch gesetzt.
3. Unter **Settings → Environment Variables** eintragen:
   - `ANTHROPIC_API_KEY`: dein Schlüssel aus der [Anthropic Console](https://console.anthropic.com)
   - `BETTER_AUTH_SECRET`: ein zufälliger Wert, z. B. aus `openssl rand -base64 32`
   - optional für eine natürliche Stimme im Sprachmodus: `ELEVENLABS_API_KEY` und `ELEVENLABS_VOICE_ID` (aus deinem [ElevenLabs](https://elevenlabs.io)-Konto). Ohne diese Werte nutzt Jarvis die deutsche Stimme des Browsers.
4. **Deploy** klicken. Beim Build werden die Datenbanktabellen automatisch angelegt.

Danach ist Jarvis unter deiner Vercel-Adresse (z. B. `https://jarvis-xyz.vercel.app`) von überall erreichbar.
**Auf dem Handy installieren:** die Adresse öffnen, dann am iPhone *Teilen → Zum Home-Bildschirm* bzw. unter Android *Menü → App installieren*.

Status prüfen: `https://<deine-adresse>/api/health`

## Lokal starten

```bash
npm install
cp .env.example .env.local   # ANTHROPIC_API_KEY eintragen
npm run dev                  # http://localhost:3000
```

Ohne `DATABASE_URL` wird automatisch eine eingebettete Datenbank in `.data/pglite` verwendet, du musst nichts installieren.
Ohne API-Schlüssel kannst du die App im Demo-Modus ausprobieren: `JARVIS_MOCK=1 npm run dev`.

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver |
| `npm run build` | Datenbank migrieren (falls `DATABASE_URL` gesetzt ist) und Produktions-Build |
| `npm run lint` / `npm run typecheck` | Codequalität prüfen |
| `npm test` | Unit-Tests (Werkzeuge, Gedächtnis, Einträge, Anhänge, Chat-Loop mit dem echten SDK gegen eine simulierte API) |
| `npm run test:e2e` | Browser-Tests auf Desktop und Handy: Chat, Gedächtnis, Erinnerungen, Anhänge, Sprachmodus (vorher `npm run build`) |
| `npm run db:generate` | Neue Migration nach Änderungen an `src/lib/db/schema.ts` |

## Aufbau

```
src/lib/ai/chat.ts        Chat-Loop: Claude Tool Runner, Streaming, Fehler- und Ablehnungsbehandlung
src/lib/ai/tools.ts       Werkzeuge: Wetter, Rechner, Uhrzeit, Gedächtnis, Aufgaben/Notizen/Erinnerungen, Websuche/Webseiten
src/lib/ai/context.ts     Nutzerkontext (Gedächtnis, Zeitzone, Sprachmodus) als Systemnachricht im Gespräch
src/lib/user-data.ts      Datenbankzugriff für Gedächtnis, Einträge und Anhänge (immer pro Nutzer)
src/app/api/files         Upload von Bildern/PDFs/Text in die Anthropic Files API
src/app/api/tts           Optionale ElevenLabs-Sprachausgabe
src/components/voice-mode.tsx   Sprachmodus
src/components/organizer.tsx    Aufgaben, Erinnerungen, Notizen, Gedächtnis
src/lib/ai/mock-fetch.ts  Simulierte Claude-API für Tests und den Demo-Modus
src/lib/db/               Drizzle-Schema, Neon (Produktion) oder PGlite (lokal)
src/lib/auth.ts           Login (Better Auth)
src/app/api/chat          Streaming-Endpunkt (NDJSON)
src/components/           Chat-Oberfläche
public/sw.js              Service Worker (PWA)
```

### Technische Details

- Verlauf: Jede Antwort wird mit allen Content-Blöcken unverändert gespeichert (Text, Gedanken, Werkzeugaufrufe) und beim nächsten Turn so zurückgesendet. Dadurch bleibt der Kontext vollständig.
- Lehnt Claude eine Anfrage ab, springt per serverseitigem Fallback (`fallbacks: "default"`) automatisch ein passendes Ausweichmodell ein.
- Denktiefe: `effort: "medium"`, einstellbar über `JARVIS_EFFORT`. Modell über `JARVIS_MODEL`.
- Kontext: Der System-Prompt bleibt pro Gespräch unverändert (Prompt-Cache und Gedankengang bleiben gültig). Gedächtnis, Zeitzone und Sprachmodus werden als `role: "system"`-Nachricht angehängt, nur wenn sie sich geändert haben. Ändert sich nach einem Update der Prompt oder die Werkzeugliste, verwirft die API ältere Gedankenblöcke automatisch (`prefix_mismatch_behavior: "drop_block"`), statt mit einem Fehler abzubrechen.
- Anhänge: Dateien werden über die [Files API](https://platform.claude.com/docs/en/build-with-claude/files) einmal hochgeladen und im Verlauf per `file_id` referenziert (max. 4 MB pro Datei wegen des Vercel-Limits, große Fotos werden im Browser verkleinert). Sie bleiben im Anthropic-Konto gespeichert, auch wenn das Gespräch gelöscht wird.
- Erinnerungen: Die App prüft alle 30 Sekunden auf fällige Einträge, solange sie geöffnet ist (auch im Hintergrund-Tab). Push-Benachrichtigungen bei geschlossener App sind noch nicht eingebaut.
- Sicherheit: Jede Datenbankabfrage ist auf den angemeldeten Nutzer beschränkt, Eingaben werden mit Zod geprüft und der Rechner läuft in einer eingeschränkten mathjs-Instanz.
