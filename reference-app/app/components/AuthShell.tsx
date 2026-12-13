import type { ReactNode } from "react";
import { Logo } from "./Logo";
import { SecuredBy } from "./SecuredBy";

/**
 * Split-screen layout shared by the sign-in, sign-up and reset pages. The
 * SentinelAuth form sits inside a `.sentinel-theme` card, so it inherits
 * Ledgerline's colors, type and radii through CSS custom properties.
 */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
  notice,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
  notice?: ReactNode;
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-[#0c1f1d] p-12 text-white lg:flex lg:flex-col">
        <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand/40 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-accent/15 blur-3xl" />
        <Logo light />
        <div className="relative mt-auto max-w-md">
          <p className="text-3xl font-semibold leading-tight tracking-tight">
            “We send 40 invoices a month. Ledgerline gets us paid nine days faster.”
          </p>
          <p className="mt-5 text-sm text-white/60">Rafa Mendes · Founder, Little Lantern Design</p>
          <div className="mt-12 grid grid-cols-3 gap-6 border-t border-white/10 pt-8 text-sm">
            <Stat value="9 days" label="faster payment" />
            <Stat value="2FA" label="for every team" />
            <Stat value="0" label="passwords in our database" />
          </div>
        </div>
      </aside>

      <main className="flex flex-col px-6 py-8 sm:px-12">
        <div className="lg:hidden">
          <Logo />
        </div>
        <div className="mx-auto my-auto w-full max-w-sm py-12">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-muted">{subtitle}</p>
          {notice && <div className="mt-6">{notice}</div>}
          <div className="sentinel-theme mt-8 min-h-64">{children}</div>
          {footer && <div className="mt-8 text-sm text-muted">{footer}</div>}
        </div>
        <SecuredBy className="mx-auto" />
      </main>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <p className="text-xl font-semibold">{value}</p>
      <p className="mt-1 text-white/50">{label}</p>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "success" | "warn"; children: ReactNode }) {
  const styles = {
    info: "border-brand/20 bg-brand-soft/50 text-brand-strong",
    success: "border-emerald-200 bg-emerald-50 text-emerald-800",
    warn: "border-amber-200 bg-amber-50 text-amber-900",
  }[tone];
  return <div className={`rounded-lg border px-3.5 py-2.5 text-sm ${styles}`}>{children}</div>;
}

export function FormSkeleton() {
  return (
    <div className="animate-pulse space-y-5" aria-label="Loading">
      <div className="h-16 rounded-lg bg-stone-200/70" />
      <div className="h-16 rounded-lg bg-stone-200/70" />
      <div className="h-11 rounded-lg bg-brand/30" />
    </div>
  );
}
