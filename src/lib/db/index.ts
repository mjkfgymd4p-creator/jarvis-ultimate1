import "server-only";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { schema } from "./schema";

/**
 * Database access.
 *
 * - With `DATABASE_URL` set (production, e.g. Neon via the Vercel Marketplace)
 *   the Neon serverless HTTP driver is used. Migrations run at build time
 *   (`npm run db:migrate`, wired into `npm run build`).
 * - Without it (local development, tests) an embedded PGlite database is
 *   created in `.data/pglite` and migrated automatically, so the app runs with
 *   zero setup.
 */
export type Database = PgliteDatabase<typeof schema>;

async function createDatabase(): Promise<Database> {
  const url = process.env.DATABASE_URL;

  if (url) {
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    // Both drivers expose the same query builder API used by this app.
    return drizzle({ client: neon(url), schema }) as unknown as Database;
  }

  if (process.env.VERCEL) {
    throw new Error(
      "DATABASE_URL fehlt. Verbinde eine Postgres-Datenbank (z. B. Neon über den Vercel Marketplace) mit dem Projekt.",
    );
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");

  const dataDir =
    process.env.PGLITE_DATA_DIR ?? path.join(process.cwd(), ".data", "pglite");
  if (dataDir !== "memory://") await mkdir(dataDir, { recursive: true });
  const client = dataDir === "memory://" ? new PGlite() : new PGlite(dataDir);
  const db = drizzle({ client, schema });
  await migrate(db, {
    migrationsFolder: path.join(process.cwd(), "drizzle"),
  });
  return db;
}

// Created on first use (never at import or build time) and reused across
// requests and hot reloads. A failed attempt is retried on the next call.
const globalForDb = globalThis as unknown as { __jarvisDb?: Promise<Database> };

export function getDb(): Promise<Database> {
  if (!globalForDb.__jarvisDb) {
    globalForDb.__jarvisDb = createDatabase().catch((err) => {
      globalForDb.__jarvisDb = undefined;
      throw err;
    });
  }
  return globalForDb.__jarvisDb;
}
