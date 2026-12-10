import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { headers } from "next/headers";
import { getDb, type Database } from "./db";
import { schema } from "./db/schema";

function createAuth(db: Database) {
  return betterAuth({
    appName: "Jarvis",
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      autoSignIn: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 Tage angemeldet bleiben
      updateAge: 60 * 60 * 24,
    },
    trustedOrigins: process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;
let authPromise: Promise<Auth> | undefined;

/** The Better Auth instance, created on first use (not at build time). */
export function getAuth(): Promise<Auth> {
  if (!authPromise) {
    authPromise = getDb()
      .then(createAuth)
      .catch((err) => {
        authPromise = undefined;
        throw err;
      });
  }
  return authPromise;
}

/** Returns the signed-in user for the current request, or null. */
export async function getCurrentUser() {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user ?? null;
}
