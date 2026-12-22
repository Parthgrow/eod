// The jiraai mark: the sun on the horizon, with the board's rows below it.
// One SVG source for the top bar, the landing page and auth screens; the
// favicon (app/icon.svg) uses the same paths.

export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <rect width="64" height="64" rx="15" fill="#171412" />
      <path d="M17 34 A15 15 0 0 1 47 34Z" fill="#f59e0b" />
      <path d="M10 34h44" stroke="#faf7f2" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M18 42h28M23 49h18" stroke="#78716c" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-display font-bold tracking-tight [font-stretch:87%] ${className}`}>
      jira<span className="text-sun">ai</span>
    </span>
  );
}

export default function Logo({ size = 24, className = "", wordClass = "text-lg" }: { size?: number; className?: string; wordClass?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`} aria-label="jiraai">
      <LogoMark size={size} />
      <Wordmark className={wordClass} />
    </span>
  );
}
