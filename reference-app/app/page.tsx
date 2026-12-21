import Link from "next/link";
import { Logo } from "./components/Logo";
import { SecuredBy } from "./components/SecuredBy";
import { NavAuthLinks } from "./components/NavAuthLinks";

const features = [
  {
    title: "Invoices in under a minute",
    body: "Pick a client, add the work, send. Ledgerline numbers, dates and tracks every invoice for you.",
  },
  {
    title: "Know who owes what",
    body: "Overdue, sent, paid: one view of your receivables, with totals that update as clients pay.",
  },
  {
    title: "Client book",
    body: "Keep contacts and billing emails in one place, and see lifetime revenue per client.",
  },
];

const security = [
  [
    "Two-factor authentication",
    "Any user can turn on TOTP 2FA from Settings; sign-in asks for the code automatically.",
  ],
  [
    "Short-lived access tokens",
    "RS256-signed tokens that expire in minutes, renewed silently in the background.",
  ],
  [
    "Refresh tokens out of reach",
    "With a custom auth domain, refresh tokens live in HttpOnly cookies JavaScript cannot read.",
  ],
  [
    "Signed out everywhere at once",
    "Sign out in one tab and every open tab follows, with no stale sessions left behind.",
  ],
];

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <Logo />
        <nav className="flex items-center gap-6 text-sm">
          <a
            href="#features"
            className="hidden text-muted hover:text-foreground sm:inline"
          >
            Features
          </a>
          <a
            href="#security"
            className="hidden text-muted hover:text-foreground sm:inline"
          >
            Security
          </a>
          <a
            href="#pricing"
            className="hidden text-muted hover:text-foreground sm:inline"
          >
            Pricing
          </a>
          <NavAuthLinks />
        </nav>
      </header>

      <main className="flex-1">
        <section className="mx-auto grid max-w-6xl items-center gap-14 px-6 pb-24 pt-14 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <p className="inline-flex rounded-full border border-brand/20 bg-brand-soft/60 px-3 py-1 text-xs font-medium text-brand-strong">
              Built for freelancers and small studios
            </p>
            <h1 className="mt-6 text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
              Get paid for your work,{" "}
              <span className="text-brand">not your paperwork.</span>
            </h1>
            <p className="mt-6 max-w-lg text-lg leading-8 text-muted">
              Ledgerline sends your invoices, keeps track of who has paid, and
              shows you what&apos;s coming in this month.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-4">
              <Link
                href="/register"
                className="rounded-lg bg-brand px-5 py-3 text-sm font-medium text-white shadow-sm hover:bg-brand-strong"
              >
                Start free
              </Link>
              <Link
                href="/login"
                className="rounded-lg border border-line bg-white px-5 py-3 text-sm font-medium hover:border-stone-300"
              >
                Sign in
              </Link>
              <SecuredBy />
            </div>
          </div>
          <HeroPreview />
        </section>

        <section id="features" className="border-y border-line bg-white">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 md:grid-cols-3">
            {features.map((f) => (
              <div key={f.title}>
                <h3 className="font-semibold">{f.title}</h3>
                <p className="mt-2 text-sm leading-6 text-muted">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="security" className="mx-auto max-w-6xl px-6 py-24">
          <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr]">
            <div>
              <p className="text-sm font-medium text-brand">Security</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">
                Your clients&apos; data deserves real auth.
              </h2>
              <p className="mt-4 leading-7 text-muted">
                Ledgerline doesn&apos;t build its own login. Sign-up, sign-in,
                password resets and 2FA run on SentinelAuth, restyled to look
                like the rest of the app.
              </p>
            </div>
            <dl className="grid gap-6 sm:grid-cols-2">
              {security.map(([t, b]) => (
                <div
                  key={t}
                  className="rounded-xl border border-line bg-white p-5"
                >
                  <dt className="font-medium">{t}</dt>
                  <dd className="mt-1.5 text-sm leading-6 text-muted">{b}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section id="pricing" className="border-t border-line bg-white">
          <div className="mx-auto grid max-w-6xl gap-6 px-6 py-24 md:grid-cols-2">
            <Plan
              name="Solo"
              price="$0"
              note="Up to 5 clients"
              items={[
                "Unlimited invoices",
                "Payment tracking",
                "Two-factor authentication",
              ]}
            />
            <Plan
              name="Studio"
              price="$12"
              note="per month · unlimited clients"
              items={[
                "Everything in Solo",
                "Unlimited clients",
                "Priority support",
              ]}
              highlight
            />
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-8 text-sm text-muted">
          <p>
            © {new Date().getFullYear()} Ledgerline. A SentinelAuth reference
            app; the company is fictional.
          </p>
          <div className="flex items-center gap-5">
            {process.env.NEXT_PUBLIC_PRIVACY_URL && (
              <a
                href={process.env.NEXT_PUBLIC_PRIVACY_URL}
                className="hover:text-foreground"
              >
                Privacy
              </a>
            )}
            <SecuredBy />
          </div>
        </div>
      </footer>
    </div>
  );
}

function Plan({
  name,
  price,
  note,
  items,
  highlight = false,
}: {
  name: string;
  price: string;
  note: string;
  items: string[];
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border p-8 ${highlight ? "border-brand bg-[#0c1f1d] text-white" : "border-line"}`}
    >
      <p className="font-medium">{name}</p>
      <p className="mt-4 text-4xl font-semibold tracking-tight">{price}</p>
      <p
        className={`mt-1 text-sm ${highlight ? "text-white/60" : "text-muted"}`}
      >
        {note}
      </p>
      <ul className="mt-6 space-y-2 text-sm">
        {items.map((i) => (
          <li key={i} className="flex gap-2">
            <span className={highlight ? "text-teal-300" : "text-brand"}>
              ✓
            </span>
            {i}
          </li>
        ))}
      </ul>
      <Link
        href="/register"
        className={`mt-8 block rounded-lg px-4 py-2.5 text-center text-sm font-medium ${
          highlight
            ? "bg-white text-foreground hover:bg-stone-100"
            : "bg-brand text-white hover:bg-brand-strong"
        }`}
      >
        Get started
      </Link>
    </div>
  );
}

function HeroPreview() {
  const rows = [
    [
      "INV-1046",
      "Kestrel Logistics",
      "$5,400",
      "Draft",
      "bg-stone-100 text-stone-600",
    ],
    [
      "INV-1044",
      "Northgate Clinic",
      "$3,600",
      "Sent",
      "bg-sky-50 text-sky-700",
    ],
    [
      "INV-1042",
      "Kestrel Logistics",
      "$7,250",
      "Overdue",
      "bg-rose-50 text-rose-700",
    ],
    [
      "INV-1041",
      "Harbor & Pine",
      "$4,800",
      "Paid",
      "bg-emerald-50 text-emerald-700",
    ],
  ];
  return (
    <div className="relative">
      <div className="absolute -inset-6 -z-10 rounded-[2rem] bg-gradient-to-br from-brand-soft via-transparent to-amber-100/60 blur-2xl" />
      <div className="rounded-2xl border border-line bg-white p-6 shadow-xl shadow-stone-900/5">
        <div className="grid grid-cols-3 gap-3">
          {[
            ["Outstanding", "$16,250"],
            ["Paid · 30d", "$6,300"],
            ["Overdue", "$7,250"],
          ].map(([l, v]) => (
            <div key={l} className="rounded-lg bg-stone-50 p-3">
              <p className="text-xs text-muted">{l}</p>
              <p className="mt-1 font-semibold">{v}</p>
            </div>
          ))}
        </div>
        <div className="mt-5 divide-y divide-line text-sm">
          {rows.map(([n, c, a, s, cls]) => (
            <div key={n} className="flex items-center justify-between py-3">
              <div>
                <p className="font-medium">{c}</p>
                <p className="font-mono text-xs text-muted">{n}</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-medium tabular-nums">{a}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}
                >
                  {s}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
