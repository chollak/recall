"use client";

import { useEffect, useState } from "react";
import { startLogin } from "./actions";

type State = { step: "idle" } | { step: "waiting"; requestId: string; botLink: string };

export function LoginButton() {
  const [state, setState] = useState<State>({ step: "idle" });

  useEffect(() => {
    if (state.step !== "waiting") return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/auth/login/${state.requestId}`, { cache: "no-store" });
      const body = (await res.json()) as { status: string };
      if (body.status === "ok") window.location.assign("/");
    }, 2000);
    return () => clearInterval(timer);
  }, [state]);

  if (state.step === "waiting") {
    return (
      <div className="flex flex-col gap-3">
        <a
          href={state.botLink}
          target="_blank"
          rel="noreferrer"
          className="rounded-lg bg-sky-600 px-4 py-3 text-center font-medium text-white"
        >
          Открыть бота в Telegram
        </a>
        <p className="text-sm text-neutral-500">
          Нажмите «Старт» в боте. Эта страница сама откроет вашу ленту.
        </p>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={async () => setState({ step: "waiting", ...(await startLogin()) })}
      className="rounded-lg bg-sky-600 px-4 py-3 font-medium text-white"
    >
      Войти через Telegram
    </button>
  );
}
