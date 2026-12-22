"use client";

import Link from "next/link";
import { useActionState } from "react";
import { login } from "@/app/actions/auth";
import Logo from "@/app/Logo";

export default function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(login, undefined);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-8 min-h-screen bg-zinc-50 dark:bg-black px-6">
      <Link href="/" aria-label="jiraai home" className="rounded-md">
        <Logo size={32} wordClass="text-[26px]" />
      </Link>
      <form
        action={action}
        className="w-full max-w-sm flex flex-col gap-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 shadow-lg shadow-black/5 dark:shadow-black/40"
      >
        <input type="hidden" name="next" value={next} />
        <h1 className="text-xl font-semibold text-black dark:text-zinc-50">Sign in</h1>

        <div className="flex flex-col gap-1">
          <label htmlFor="email" className="text-sm text-zinc-600 dark:text-zinc-400">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoFocus
            className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm outline-none focus:border-black dark:focus:border-sun"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="password" className="text-sm text-zinc-600 dark:text-zinc-400">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            required
            className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm outline-none focus:border-black dark:focus:border-sun"
          />
        </div>

        {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}

        <button
          type="submit"
          disabled={pending}
          className="mt-2 rounded-full bg-sun text-night hover:bg-amber-400 transition-colors px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {pending ? "Signing in..." : "Sign in"}
        </button>

        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
          or
          <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
        </div>

        {/* Wired up once lib/auth/index.ts registers a "google" provider — see AuthProvider/OAuthProvider in lib/auth/types.ts */}
        <button
          type="button"
          disabled
          title="Coming soon"
          className="flex items-center justify-center gap-2 rounded-full border border-zinc-200 dark:border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-400 dark:text-zinc-600 cursor-not-allowed"
        >
          Continue with Google
        </button>

        <p className="text-sm text-zinc-500 text-center">
          Don&apos;t have an account?{" "}
          <Link href={next !== "/" ? `/signup?next=${encodeURIComponent(next)}` : "/signup"} className="underline">
            Sign up
          </Link>
        </p>
      </form>
    </div>
  );
}
