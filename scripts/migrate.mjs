// Applies the SQL migrations in ./drizzle to the Postgres database named by
// DATABASE_URL. Runs before `next build`, so every deployment has an
// up-to-date schema. Without DATABASE_URL it does nothing (local development
// uses an embedded PGlite database that migrates itself).
import path from "node:path";

const url = process.env.DATABASE_URL;

if (!url) {
  console.log("[migrate] DATABASE_URL nicht gesetzt – übersprungen (lokal wird PGlite genutzt).");
  process.exit(0);
}

const { neon } = await import("@neondatabase/serverless");
const { drizzle } = await import("drizzle-orm/neon-http");
const { migrate } = await import("drizzle-orm/neon-http/migrator");

const db = drizzle({ client: neon(url) });
await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
console.log("[migrate] Datenbank ist auf dem neuesten Stand.");
