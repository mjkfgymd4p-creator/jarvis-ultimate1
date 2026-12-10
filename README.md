# Jarvis – dein persönlicher KI-Assistent

Jarvis ist ein KI-Assistent auf Basis von **Claude** (Anthropic). Er läuft als Web-App im Browser auf Handy, Tablet und PC und lässt sich als App installieren (PWA). Deine Gespräche werden in einer Datenbank gespeichert und über alle Geräte synchronisiert.

## Funktionen

- 💬 **Chat mit Claude** (`claude-opus-5-5`), Antworten werden live gestreamt, inklusive einsehbarem Gedankengang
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
| `npm test` | Unit-Tests (Werkzeuge, Chat-Loop mit dem echten SDK gegen eine simulierte API) |
| `npm run test:e2e` | Browser-Tests auf Desktop und Handy (vorher `npm run build`) |
| `npm run db:generate` | Neue Migration nach Änderungen an `src/lib/db/schema.ts` |

## Aufbau

```
src/lib/ai/chat.ts        Chat-Loop: Claude Tool Runner, Streaming, Fehler- und Ablehnungsbehandlung
src/lib/ai/tools.ts       Werkzeuge: Wetter, Rechner, Uhrzeit, Websuche/Webseiten (Server-Tools)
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
- Sicherheit: Jede Datenbankabfrage ist auf den angemeldeten Nutzer beschränkt, Eingaben werden mit Zod geprüft und der Rechner läuft in einer eingeschränkten mathjs-Instanz.
