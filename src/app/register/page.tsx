import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "Registrieren – Jarvis" };

export default function RegisterPage() {
  return <AuthForm mode="register" />;
}
