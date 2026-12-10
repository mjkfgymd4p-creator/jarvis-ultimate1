"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { signIn, signUp } from "@/lib/auth-client";
import { Logo } from "./logo";

const ERRORS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "E-Mail oder Passwort ist falsch.",
  USER_ALREADY_EXISTS: "Für diese E-Mail gibt es schon ein Konto. Bitte anmelden.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "Für diese E-Mail gibt es schon ein Konto. Bitte anmelden.",
  PASSWORD_TOO_SHORT: "Das Passwort muss mindestens 8 Zeichen haben.",
  PASSWORD_TOO_LONG: "Das Passwort ist zu lang.",
  INVALID_EMAIL: "Bitte eine gültige E-Mail-Adresse eingeben.",
};

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const result =
        mode === "register"
          ? await signUp.email({ name: name.trim() || email.split("@")[0], email, password })
          : await signIn.email({ email, password, rememberMe: true });
      if (result.error) {
        setError(
          ERRORS[result.error.code ?? ""] ?? result.error.message ?? "Das hat nicht geklappt.",
        );
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Keine Verbindung zum Server. Bitte erneut versuchen.");
    } finally {
      setPending(false);
    }
  }

  const isRegister = mode === "register";

  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo className="h-16 w-16" />
          <h1 className="mt-4 text-2xl font-semibold">
            {isRegister ? "Konto erstellen" : "Willkommen zurück"}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {isRegister
              ? "Ein Konto, deine Gespräche auf allen Geräten."
              : "Melde dich an, um mit Jarvis zu sprechen."}
          </p>
        </div>

        <form
          onSubmit={onSubmit}
          className="space-y-4 rounded-2xl border border-border bg-panel p-6 shadow-xl"
        >
          {isRegister && (
            <Field label="Name" htmlFor="name">
              <input
                id="name"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
                placeholder="Wie soll Jarvis dich nennen?"
              />
            </Field>
          )}
          <Field label="E-Mail" htmlFor="email">
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Passwort" htmlFor="password">
            <input
              id="password"
              type="password"
              required
              minLength={8}
              autoComplete={isRegister ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
          </Field>

          {error && (
            <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-xl bg-accent py-2.5 font-semibold text-[#0b1020] transition hover:brightness-110 disabled:opacity-60"
          >
            {pending ? "Bitte warten…" : isRegister ? "Registrieren" : "Anmelden"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-muted">
          {isRegister ? "Schon ein Konto? " : "Noch kein Konto? "}
          <Link href={isRegister ? "/login" : "/register"} className="font-medium text-accent">
            {isRegister ? "Anmelden" : "Jetzt registrieren"}
          </Link>
        </p>
      </div>
    </main>
  );
}

const inputClass =
  "w-full rounded-xl border border-border bg-panel-2 px-3.5 py-2.5 outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/30";

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}
