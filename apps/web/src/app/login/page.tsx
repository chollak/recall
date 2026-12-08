import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/session";
import { LoginButton } from "./login-button";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Recall</h1>
        <p className="mt-2 text-neutral-600">Ваш ИИ «второй мозг». Вход через Telegram-бота.</p>
      </div>
      <LoginButton />
      {process.env.NODE_ENV !== "production" && (
        <a href="/api/auth/dev-login" className="text-sm text-neutral-500 underline">
          Войти как dev-пользователь (только локально)
        </a>
      )}
    </main>
  );
}
