import Link from "next/link";

export function Logo({
  href = "/",
  light = false,
}: {
  href?: string;
  light?: boolean;
}) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-2.5 font-semibold tracking-tight"
    >
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand text-white shadow-sm">
        <svg
          viewBox="0 0 24 24"
          className="h-4.5 w-4.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <path d="M5 5v14h14" />
          <path d="M9 14l3-3 3 2 4-5" />
        </svg>
      </span>
      <span className={light ? "text-white" : "text-foreground"}>
        Ledgerline
      </span>
    </Link>
  );
}
