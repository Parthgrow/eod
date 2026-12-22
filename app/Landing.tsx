import Link from "next/link";
import Logo, { LogoMark } from "@/app/Logo";
import s from "@/app/landing.module.css";

// The public page at "/" for signed-out visitors. Server-rendered, no client
// JS: the hero's intro plays once in CSS (and is skipped with reduced motion).

const PROMPT = "API-12 shipped, move it to done";

const ASKS: { say: string; does: string }[] = [
  { say: "File these four bugs from the spec as P1 on the Support board.", does: "create_ticket ×4" },
  { say: "What's assigned to me that isn't done yet?", does: "list_tickets" },
  { say: "Move SUP-42 to done and note what fixed it.", does: "update_ticket · add_ticket_message" },
  { say: "What changed on the API board yesterday, and who did it?", does: "list_activity" },
  { say: "Add a Hiring board with Applied, Interview and Offer columns.", does: "create_board" },
  { say: "Write my update from the tickets I closed today.", does: "save_eod" },
];

const POINTS: { title: string; body: string }[] = [
  {
    title: "Boards shaped like your work",
    body: "Start from Kanban, a support desk or a pipeline, then make the columns and fields your own.",
  },
  {
    title: "Invite anyone with a link",
    body: "Teammates join with any email, personal or company. Keep a personal workspace and team ones side by side.",
  },
  {
    title: "See who changed what",
    body: "Every ticket keeps its history. Changes Claude makes are marked, so nothing moves without a trace.",
  },
  {
    title: "One feed for the day",
    body: "Everyone posts what they shipped, or asks Claude to write it. The team reads one feed instead of a standup.",
  },
];

function Card({ id, title, className = "" }: { id: string; title: string; className?: string }) {
  return (
    <div className={`rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-2 ${className}`}>
      <div className="font-mono text-[10px] text-haze">{id}</div>
      <div className="mt-0.5 text-[12px] leading-snug text-daylight">{title}</div>
    </div>
  );
}

function CreateButton({ className = "" }: { className?: string }) {
  return (
    <Link
      href="/signup"
      className={`inline-flex items-center rounded-full bg-sun px-5 py-2.5 text-sm font-semibold text-night hover:bg-amber-400 transition-colors ${className}`}
    >
      Create your workspace
    </Link>
  );
}

export default function Landing() {
  return (
    <div className="min-h-screen overflow-x-hidden bg-night text-daylight">
      {/* -- top bar -- */}
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" aria-label="jiraai home" className="rounded-md">
          <Logo size={28} wordClass="text-[22px]" />
        </Link>
        <nav className="flex items-center gap-5 text-sm">
          <a href="#claude" className="hidden text-haze hover:text-daylight sm:inline">
            Connect Claude
          </a>
          <Link href="/login" className="text-haze hover:text-daylight">
            Sign in
          </Link>
          <Link
            href="/signup"
            className="rounded-full border border-stone-700 px-4 py-1.5 font-medium hover:border-sun hover:text-sun transition-colors"
          >
            Get started
          </Link>
        </nav>
      </header>

      {/* -- hero -- */}
      <section className="mx-auto max-w-6xl px-6 pt-14 sm:pt-20">
        <h1 className="font-display font-extrabold leading-[0.88] tracking-[-0.015em] [font-stretch:82%] text-[clamp(68px,12vw,172px)]">
          Ship by
          <br />
          <span className="text-sun">sundown.</span>
        </h1>
        <div className="mt-8 grid gap-8 sm:grid-cols-[1fr_auto] sm:items-end">
          <p className="max-w-xl text-lg leading-relaxed text-haze sm:text-xl">
            The issue tracker for small teams that move at AI speed. Connect Claude, say what changed, and your
            board keeps up.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <CreateButton />
            <a
              href="#claude"
              className="inline-flex items-center gap-2 rounded-full border border-sun/50 bg-sun/10 px-5 py-2.5 text-sm font-semibold text-sun hover:bg-sun/20 transition-colors"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-sun" />
              Connect Claude
            </a>
          </div>
        </div>
      </section>

      {/* -- the horizon: sun rising behind a board that Claude moves -- */}
      <section aria-label="Claude moving a card on a jiraai board" className={`${s.stage} mt-24 sm:mt-40`}>
        <div className="relative mx-auto max-w-6xl px-6">
          <div className={s.sun} aria-hidden="true" />
          <div className="relative mx-auto mb-[-1px] grid max-w-4xl overflow-hidden rounded-t-2xl border border-b-0 border-stone-700 bg-night/85 backdrop-blur-md md:grid-cols-[5fr_7fr]">
            {/* Claude */}
            <div className="border-b border-stone-800 p-5 font-mono text-[12.5px] leading-relaxed md:border-b-0 md:border-r">
              <div className="mb-4 flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-haze">
                <span className="h-2 w-2 rounded-full bg-sun" aria-hidden="true" /> Claude
              </div>
              <div className="text-haze">you</div>
              <div className="text-daylight">
                <span
                  className={s.typed}
                  style={{ "--chars": `${PROMPT.length}ch`, "--steps": PROMPT.length } as React.CSSProperties}
                >
                  {PROMPT}
                </span>
                <span className={s.caret} aria-hidden="true" />
              </div>
              <div className={`${s.reply} mt-4`}>
                <div className="text-haze">claude</div>
                <div className="text-sun">update_ticket API-12 → Done</div>
                <div className="text-daylight">Moved API-12 to Done and noted the release.</div>
              </div>
            </div>
            {/* Board */}
            <div className="p-5">
              <div className="grid grid-cols-3 gap-[10px] text-[11px] uppercase tracking-[0.12em] text-haze">
                <div>To do</div>
                <div>In progress</div>
                <div>Done</div>
              </div>
              <div className="relative mt-3">
                <div className="grid grid-cols-3 gap-[10px]">
                  <div className="flex flex-col gap-[10px]">
                    <div className="h-[58px]" aria-hidden="true" />
                    <Card id="GEN-9" title="Fix the flaky login test" />
                    <Card id="SUP-44" title="Refund webhook retries" />
                  </div>
                  <div className="flex flex-col gap-[10px]">
                    <Card id="API-15" title="Rate-limit the export endpoint" />
                    <Card id="GEN-12" title="Onboarding email copy" />
                  </div>
                  <div className="flex flex-col gap-[10px]">
                    <div className="h-[58px]" aria-hidden="true" />
                    <Card id="SUP-42" title="Duplicate invoices on retry" />
                  </div>
                </div>
                <div className={`${s.mover} top-0`}>
                  <div className={`${s.moverCard} relative h-[58px] rounded-lg border bg-stone-900 px-2.5 py-2`}>
                    <div className="font-mono text-[10px] text-haze">API-12</div>
                    <div className="mt-0.5 text-[12px] leading-snug text-daylight">Ship CSV export</div>
                    <span className={`${s.check} absolute right-2 top-2 text-sun`} aria-hidden="true">
                      ✓
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className={s.horizon} aria-hidden="true" />
      </section>
      <div className={s.reflection} aria-hidden="true">
        <span style={{ width: "min(440px, 60vw)" }} />
        <span style={{ width: "min(260px, 36vw)" }} />
      </div>

      {/* -- Connect Claude -- */}
      <section id="claude" className="mx-auto max-w-6xl scroll-mt-8 px-6 pt-28 sm:pt-36">
        <div className="grid gap-12 lg:grid-cols-[5fr_6fr] lg:gap-16">
          <div>
            <p className="text-sm font-semibold text-sun">Connect Claude</p>
            <h2 className="mt-3 font-display text-5xl font-bold leading-[0.95] tracking-tight [font-stretch:80%] sm:text-6xl">
              Your board,
              <br />
              inside Claude.
            </h2>
            <p className="mt-5 max-w-md text-haze leading-relaxed">
              jiraai comes with an MCP server. Add it once and Claude can read and change your boards, tickets,
              projects and daily updates, in Claude Code, on claude.ai, and in the desktop and mobile apps. One
              token covers every workspace you&apos;re in.
            </p>
            <ol className="mt-8 space-y-5">
              {[
                ["Create a token", "In Settings, under Connect Claude. It's shown once, so copy it then."],
                ["Add the server", "Paste one command into Claude Code, or add a custom connector on claude.ai."],
                ["Ask in plain words", "Claude finds the right workspace, board and fields, and makes the change."],
              ].map(([title, body], i) => (
                <li key={title} className="flex gap-4">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-sun/60 font-mono text-xs text-sun">
                    {i + 1}
                  </span>
                  <div>
                    <div className="font-medium">{title}</div>
                    <div className="text-sm text-haze">{body}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="self-start overflow-hidden rounded-2xl border border-stone-800 bg-dusk">
            <div className="flex items-center gap-2 border-b border-stone-800 px-4 py-3 text-xs text-haze">
              <span className="h-2.5 w-2.5 rounded-full bg-stone-700" aria-hidden="true" />
              <span className="h-2.5 w-2.5 rounded-full bg-stone-700" aria-hidden="true" />
              <span className="h-2.5 w-2.5 rounded-full bg-stone-700" aria-hidden="true" />
              <span className="ml-2 font-mono">Claude Code</span>
            </div>
            <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-relaxed text-daylight">
              <span className="text-haze">$ </span>claude mcp add --transport http jiraai \{"\n"}
              {"    "}https://jiraai.in/api/mcp \{"\n"}
              {"    "}--header <span className="text-sun">&quot;Authorization: Bearer &lt;your token&gt;&quot;</span>
              {"\n\n"}
              <span className="text-haze">{"> "}</span>what&apos;s on my plate this week?{"\n"}
              <span className="text-haze">● list_tickets</span> assignee: me, not done{"\n"}
              {"  "}3 tickets: API-15, SUP-44, GEN-12
            </pre>
            <div className="border-t border-stone-800 px-5 py-4 text-sm text-haze">
              On claude.ai: <span className="text-daylight">Settings → Connectors → Add custom connector</span>, then
              paste the connector URL from your settings page.
            </div>
          </div>
        </div>
      </section>

      {/* -- things people ask -- */}
      <section className="mx-auto max-w-6xl px-6 pt-28 sm:pt-36">
        <h2 className="max-w-2xl font-display text-4xl font-bold leading-[0.98] tracking-tight [font-stretch:80%] sm:text-5xl">
          Say it the way you&apos;d say it to a teammate.
        </h2>
        <ul className="mt-10 grid border-t border-stone-800 sm:grid-cols-2">
          {ASKS.map((a) => (
            <li key={a.say} className="border-b border-stone-800 py-6 sm:odd:pr-10 sm:even:border-l sm:even:pl-10">
              <p className="text-lg leading-snug">&ldquo;{a.say}&rdquo;</p>
              <p className="mt-2 font-mono text-xs text-sun/80">{a.does}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* -- small teams -- */}
      <section className="mx-auto max-w-6xl px-6 pt-28 sm:pt-36">
        <div className="grid gap-10 lg:grid-cols-[4fr_7fr]">
          <h2 className="font-display text-4xl font-bold leading-[0.98] tracking-tight [font-stretch:80%] sm:text-5xl">
            Built for teams of two to ten.
          </h2>
          <div className="grid gap-x-10 gap-y-9 sm:grid-cols-2">
            {POINTS.map((p) => (
              <div key={p.title}>
                <h3 className="font-semibold">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-haze">{p.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* -- sundown -- */}
      <section className="mt-32 sm:mt-40">
        <div className="mx-auto max-w-6xl px-6 text-center">
          <h2 className="font-display text-5xl font-extrabold leading-[0.92] tracking-[-0.015em] [font-stretch:82%] sm:text-7xl">
            Start this morning.
            <br />
            <span className="text-sun">Ship by sundown.</span>
          </h2>
          <CreateButton className="mt-9" />
        </div>
        <div className="relative mt-16 h-[min(220px,38vw)] overflow-hidden">
          <div className={s.sunset} aria-hidden="true" />
          <div className={s.horizon} aria-hidden="true" />
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 py-10 text-sm text-haze sm:flex-row">
        <span className="inline-flex items-center gap-2">
          <LogoMark size={18} /> jiraai.in
        </span>
        <span className="text-xs text-stone-500">Not affiliated with Atlassian or Jira.</span>
        <Link href="/login" className="hover:text-daylight">
          Sign in
        </Link>
      </footer>
    </div>
  );
}
