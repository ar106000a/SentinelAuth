# Changelog

Published packages (`@sentinelauth/sdk`, `@sentinelauth/react`,
`@sentinelauth/nextjs`, `@sentinelauth/node`, `@sentinelauth/expo`,
`create-sentinelauth`, `sentinelauth` for Python, `SentinelAuth.AspNetCore` and
`org.sentinelauth` for Java) are listed by version. Changes to the hosted platform (Core API, AI engine, dashboard, deployment)
are listed by release date.

## Unreleased

### Added

- **Documentation at docs.sentinelauth.org** (`docs-site/`, built with Starlight):
  quickstart, guides for each framework, backends in Node, Python, Java and C#,
  webhooks, risk check, error codes, limits and an API reference. `/quickstart`, `/webhooks`,
  `/risk-check` and `/edge-cases` on the website redirect there. Self-hosters can
  serve it with `DOCS_DOMAIN`.
- **Users API** for the customer's server, with the secret key: find, read, block and
  delete users, and see and end their sessions (`/api/users`). `api/openapi.json`
  describes it and the risk check API.
- **SDK for Node backends** (new package `@sentinelauth/node` 0.1.0, Node 20 and
  later): checks access tokens, with middleware for Express, Fastify and Hono, and
  wraps the users API, risk checks and webhook signatures. Self-hosters update the
  API first.
- **The same for Python, C# and Java**, each 0.1.0: `sentinelauth` on PyPI (Python
  3.10, FastAPI, Flask and Django, with and without `async`), `SentinelAuth.AspNetCore`
  on NuGet (.NET 10), and `org.sentinelauth:sentinelauth` (Java 17) with
  `sentinelauth-spring-boot-starter` (Spring Boot 4) on Maven Central.
- **Webhooks:** a customer's own server hears when a user signs up, signs in, is
  asked for a code, changes the password, or is blocked, frozen or deleted. Signed
  as Standard Webhooks has it, tried eight times over 28 hours, with a log of the
  last 30 days and "Send again" in the dashboard. Migration `0022`; the Privacy Policy
  names the period.
- **Change a password while signed in**, for apps' users and for dashboard logins.
  It takes the current password (and app code), signs out every other device and
  sends an email. Users who came with Google can set a first password.
  `POST /api/auth/change-password`, `changePassword()` in the SDK and in
  `useSentinelAuth()`. Needs SDK 0.6.0; self-hosters update the API first.
- **Sessions:** see where you are signed in, and sign out one device or all others.
  `getSessions()`, `endSession()` and `endOtherSessions()` in the SDK, and "Your
  login" in the dashboard's Settings. Sessions now keep the browser and IP address,
  which the Privacy Policy says. Migration `0021`.
- **Block a user** on the Users page. It ends their sessions and keeps them out until
  they are unblocked. An access token that your own server checks stays valid until
  it expires, 15 minutes at most.
- **Export the audit log as CSV**, with the filters that are set, up to 50,000 rows.
- **A guide to the edge cases** of the risk score: VPNs, travel, new phones, shared
  networks.
- `/.well-known/security.txt`, and `deploy/restore-test.sh`, which restores the newest
  backup into a temporary database and compares it with the live one.
- **Sign-in inside mobile apps** (new package `@sentinelauth/expo` 0.1.0, for Expo
  and React Native on iOS and Android): sign-in screens, `useAuth()` with an
  offline state, and sessions in the Keychain or Keystore. Email and password only,
  no Google yet. Apps are registered by bundle ID or package name under Settings →
  Mobile apps, and their users can delete their own account
  (`POST /api/auth/delete-account`). Needs SDK 0.6.0, whose new entry
  `@sentinelauth/sdk/core` runs without a browser. Self-hosters update the API first.
- **Longer sessions in mobile apps:** people stay signed in for 90 days without
  opening the app, and for a year in any case (`MOBILE_REFRESH_IDLE_TTL`,
  `MOBILE_REFRESH_ABSOLUTE_TTL`). An app that loses its connection during a refresh
  stays signed in, however late it asks again. Websites keep 7 and 30 days.
  Expired sessions are now deleted a day after whichever limit comes first.
- **Sessions on the customer's own Next.js server** (new package
  `@sentinelauth/nextjs` 0.1.0, Next.js 15 and 16): refresh tokens in HttpOnly
  cookies on their domain, and `auth()` for server components and route handlers.
  Free on every plan. Needs the next SDK version.
- **Risk check API (beta)** for apps that keep their own login: the server asks
  `POST /api/risk/checks` how risky a sign-in looks and reports how it ended. It
  only reports, and gives no score without a history. Free, up to 50,000 checks a
  month per app. With a "Risk check" page in the dashboard. Migration
  `0020`; the Privacy Policy and Terms say what is stored.
- **Light theme** for the website and the dashboard, with a switch in the
  header. Dark stays the default. The choice is kept in a cookie,
  `sentinel_theme`, set only when the switch is used and named in the Privacy Policy.
- **Coloured code** on the quickstart and API keys pages, as in VS Code.
- **"Send a new code"** when a sign-in asks for an emailed code, up to two times.
  An earlier code that arrives late still works. New: `POST /api/auth/mfa/resend`,
  `resendMfaCode()` in the SDK and in `useSentinelAuth()`. Needs the next SDK
  version; self-hosters update the API first.
- **Owner page** in the dashboard, for the login named in `OWNER_EMAIL` and only
  with two-factor on: all customers with their state, plan and number of users, and
  website visits. Suspend an account, close it (deleted after 14 days, can be undone
  until then) or export its users without passwords, each with a code from the
  authenticator app and an entry in the customer's audit log. Migration `0019`.
- **Visit counter** for the website, without cookies or an outside service: totals
  per page and day.
- **Accounts whose email was never confirmed are deleted after 14 days**, customers'
  and users' alike. The Privacy Policy names the period.
- **For search engines:** the website has a `sitemap.xml` and a `robots.txt`, tells
  Google its name, and the sign-in and sign-up pages have titles of their own.
- **Set up with one command:** `npm create sentinelauth@latest pk_your_key` (new
  package `create-sentinelauth` 0.1.0). In an empty folder it creates a Next.js app
  with every page of the quickstart. In an existing project it adds the package, the
  settings and the missing pages without changing any code, and writes
  `SENTINELAUTH.md`, instructions for the customer's own AI assistant. The dashboard
  shows the command with the key filled in, and allows `http://localhost:3000` with
  one button.
- `GET /api/auth/providers` also returns `jwksUrl`.
- **Recovery codes.** Turning on two-factor gives 10 codes. Each replaces the phone
  once at sign-in, next to the password. With one, a user can also set up a new
  phone, which ends the old phone, the old codes and every other session.
  Needs SDK 0.5.0 to turn two-factor on; older versions keep signing in.
  Migration `0018`.
- **Two-factor for dashboard logins**, in Settings, with the same recovery codes.
- **Security emails** about every change to two-factor, outside the plan's email
  limit. After a phone was replaced, "This wasn't me" freezes the account.
- **Reset two-factor or unfreeze a user** on the Users page, after entering your
  own password (and app code). For customers there is the `customer-2fa` script,
  with a wait of 72 hours that the owner can stop by email.
- **Bot check on sign-ups, with Cloudflare Turnstile.** On for our own sign-up
  once `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set. Tenants can turn it
  on for their app in Settings with their own free keys, after updating to SDK
  0.4.0. If Cloudflare can't be reached, sign-ups go through and the sign-up
  limits still apply. The Privacy Policy names Cloudflare. Migration `0016`.
- The dashboard shows which SDK versions an app's visitors use, and asks before
  turning on the bot check when an SDK older than 0.4.0 is in use. Sign-ups the
  bot check refuses appear in the audit logs, at most one an hour for each
  reason.
- **Pricing page** at `/pricing` on the dashboard site: free during the
  beta, with the planned Free, Pro ($25 a month), Custom and Self-hosted plans and
  the founding offer (first 50 apps, 50% off Pro for a year). The page
  follows the beta switch below.
- **Plans, usage limits and payments, off until `BETA_ENDS_AT` is set.**
  - Emails and monthly active users are counted per tenant, and shown on a new
    Usage page in the dashboard.
  - Setting the date emails every tenant; limits start on it, or 30 days after
    that tenant's email if later. At a limit new sign-ups pause
    (`SIGNUPS_PAUSED`, and `signups_paused` from Google sign-in); existing users
    still sign in, with emailed codes up to twice the email limit
    (`EMAIL_LIMIT_REACHED`). Tenants are emailed at 80% and 100%.
  - New custom domains and cookie sessions then need Pro
    (`PLAN_UPGRADE_REQUIRED`); tenants already using them keep them.
  - Free includes 5,000 active users and 5,000 emails a month, Pro 50,000 of
    each. Custom limits are set per tenant with the `plan` script.
  - Extra emails: a Pro tenant can pay $0.50 per 1,000 emails over its limit, up
    to a monthly maximum it sets. Off by default, added to the next bill.
    Migration `0015`.
  - Pro through Paddle checkout (optional), or by hand with the `plan` script.
  - Migration `0014` marks the 50 oldest verified tenants as founding apps.
- **About page** at `/about`, replacing the placeholder.
- **Refund Policy** at `/refunds`, and matching Terms and Privacy updates.
- **SES bounce and complaint setup** in the deployment guide.
- **Hosted quickstart** at `/quickstart` on the dashboard site: sign up,
  allowed origins, the React provider, every page an app needs to copy
  (sign-in, sign-up, forgot password, a protected dashboard and two-factor
  settings), and verifying tokens on the backend with the JWKS URL, plus the
  same pages as plain Web Components and a go-live checklist. The header,
  footer and homepage link to it.
- **Rename your app** in Dashboard → Settings (`PUT /dashboard/me`). The change
  is recorded in the audit log. Settings also shows the tenant ID.
- **Values for your app** on the API keys page: a ready `.env.local` with the
  API address, publishable key and JWKS URL filled in.
- **Your plan, across the dashboard.** The current plan is in the top bar, and
  Free apps see what Pro adds in the menu, on the Usage page and next to
  Pro-only settings. The founding price is on the pricing page while places are
  open.
- **JWKS endpoint.** Each tenant's signing key is published at
  `GET /tenants/<tenant-id>/.well-known/jwks.json`, so backends can verify
  access tokens with any JWT library (for example `jose`'s
  `createRemoteJWKSet`) instead of pasting the PEM key. Access tokens now
  carry a `kid` header matching the key, and the dashboard's API keys page
  shows the JWKS URL. After a signing-key rotation the set holds only the new
  key, so libraries pick it up by themselves.
- **Sign in with Google** for tenants' end users. Tenants turn it on in
  Dashboard → Settings, with their own Google OAuth client or SentinelAuth's
  shared one (when the deployment provides it). The sign-in component shows
  "Continue with Google" automatically.
  - Google logins go through the same AI risk check as passwords, so risky
    ones still get an MFA step.
  - The flow uses PKCE on both legs, a nonce, single-use state, and a
    60-second one-time code back to the app; tokens never appear in URLs.
  - Accounts link by email only when Google owns the address (Gmail or
    Workspace). Linking to an account that never verified its email removes
    that account's password and signs it out everywhere. The user gets an
    email when Google is linked.
  - Google-only accounts have no password (set one with "Forgot password?")
    and confirm changes to two-factor with an emailed code.
  - New audit events: "Google sign-in linked", "Google sign-in failed"; the
    sign-in method shows in each event's details.
  - API: migration 0013 (`user_identities`, optional password, tenant Google
    settings); new settings `API_PUBLIC_URL`, `GOOGLE_CLIENT_ID`,
    `GOOGLE_CLIENT_SECRET`.

### Security

- **Changing two-factor takes the password again**, or an emailed code for
  accounts without one.
- **Limits on guessing now follow the account, not just the address.** Wrong
  passwords are limited to 100 at once, then 50 an hour and 300 a day for each
  account; wrong two-factor codes to 10 at once and 30 a day; emailed sign-in
  codes to 5 at once and 30 a day. An address the owner signed in from before is
  not held up by a stranger's guesses, and a password reset clears the limits.
- **An authenticator code works once**, and an emailed sign-in code only for the
  sign-in it was sent for.
- **"Turn off old key"** on the API keys page ends a rolled secret key at once
  instead of after 24 hours (`POST /dashboard/keys/secret/revoke-previous`).
- **Deleting a user also clears their traces in the security log:** address,
  browser, device and location. The events stay, without saying whose they were.
- **A password reset or deletion also stops sign-ins that are being finished** at
  that moment.
- Wrong, expired and used codes, and addresses without an account, all get the
  same answer.
- Changes in the dashboard are only accepted from its own pages
  (`ORIGIN_NOT_ALLOWED`).
- If the risk engine's answer holds no usable score, the app's setting for an
  unreachable engine applies.
- Requests are limited to 64 KB (webhooks 1 MB), and every field has a maximum
  length. Emailed codes are stored as keyed hashes. An IPv6 network counts as one
  visitor. The request log leaves out query strings.
- The API's database user can only reach the tables that hold tenants' own data.
- Every package was brought up to date; `pnpm audit --prod` reports nothing.
- **The dashboard has a new layout**, in the same colours. Lists open a side panel
  with details and actions, and work on phones. Settings is split into tabs with one
  Save for its changes. The sign-in, sign-up and password reset pages match it; their
  addresses stay the same.
- **The website and dashboard run on Next.js 16.** Security fixes for version 15 end
  on 31 January 2027. Nothing changes for visitors or self-hosters.
- **The API, website and dashboard run on Node.js 26.** Version 22 gets no security
  fixes after 30 April 2027. The published packages still run on the same Node
  versions as before. Self-hosters: the next build of the images brings it.
- Self-hosting: the containers sit on separate networks with fewer rights and
  capped logs, and Caddy limits request sizes. The local `docker-compose.yml`
  listens on this computer only. See the new update commands in
  `deploy/README.md`.
- **A new browser after several wrong passwords always needs a code.** With 4 or
  more wrong passwords on an account in the last hour, a sign-in from a browser
  that account has not used before is asked for a code, whatever its risk score,
  the app's risk threshold, or whether the AI engine is up. Before, an account in
  regular use scored about 0.54 at its usual hour and place, under the default
  0.70. A browser that sends no fingerprint counts as new. Someone who mistypes on
  a browser they already use is still judged by the score alone. The audit log and
  overview give the reason: "New or unrecognized browser after several wrong
  passwords".
- **Trying again no longer skips the code.** A browser was remembered as soon as
  the password was right, so a second try without entering the code looked like a
  known browser and could go straight in. It is now remembered only once the
  sign-in is complete.
- **One computer can no longer stop everyone signing in to an app.** The limit
  for a whole app was the same as for one address (40 at once, then 2 a
  second), and session refreshes used it up too. Now:

  | Requests                                    | One address    | Whole app         |
  | ------------------------------------------- | -------------- | ----------------- |
  | Sign-in, sign-up, codes and password resets | 40, then 2/s   | 400, then 20/s    |
  | Session refresh and sign-out                | 100, then 10/s | 1,000, then 100/s |

- **Apps that call the API from their own server are not blocked for their
  users' mistakes.** Such an app reaches the API from one address, so 20 failed
  sign-ins by any of its users blocked everyone for 30 minutes. Requests with
  the secret key are no longer counted against the server's address, and get the
  whole-app limit. Browsers and scripts (publishable key) are blocked as before.
  A server can send its visitor's address in `X-SentinelAuth-Client-IP`, so that
  only the visitor is limited and blocked, and only for that app. Without it the
  API can't tell an app's visitors apart, so the app must stop password guessing
  itself. The header is ignored without the secret key, and private addresses
  (such as `10.0.0.5`, usually the app's own proxy) count as unknown.
- **The security log and risk score use the visitor's address for those apps
  too.** They used the server's address, which put every user in the same place
  and hid sign-ins from unusual ones. If the server doesn't send the header, the
  address is now unknown ("—" in the audit log) instead of the server's, and the
  location checks are skipped.
- **Signing in no longer resets an address's failed sign-ins**, which let an
  attacker start over by using their own account. It now clears only the failed
  attempts for the account that signed in.
- **Nobody can hold an email that isn't theirs.** Signing up with someone else's
  email used to lock the real owner out: signing up again said the account
  existed, and there was no way to get another code. Now signing in or signing
  up again emails a new code, and the password sent with the correct code
  replaces any set before. This covers apps' users and dashboard customers.
  New codes are limited to 1 a minute, 5 an hour and 10 a day per email.
  `/api/auth/login` and `/dashboard/login` answer `EMAIL_NOT_VERIFIED` (403)
  for such accounts, whatever the password.
- **Publishable and secret keys.** Each tenant now has a publishable key
  (`pk_…`) for browser code and a secret key (`sk_…`) for servers. The API
  refuses publishable keys from servers and secret keys from browsers, so the
  secret key can no longer end up in an app's JavaScript. Tenants created
  before this change keep browser access with their existing key for 30 days
  (migration 0012), with a warning header and a dashboard banner.
- **Separate key actions.** Rolling the secret or publishable key keeps the
  old one working for 24 hours and signs no one out. Rotating the token
  signing key is a separate action (it still signs everyone out). The
  dashboard's API keys page always shows the publishable key and the token
  verification public key, which were previously shown only once.
- The demo app reads `NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY` (old variable
  still read).

### Added

- `GET /api/auth/mfa/status` reports whether the signed-in user has
  two-factor authentication on. The access token doesn't carry this flag.

- Custom auth domains in the production deployment: Caddy issues their
  certificates on demand, asking `/internal/domain-allowed` (with the edge
  secret) first, and serves them from the API, so cookie transport works on a
  single server without a separate edge proxy. `/internal/*` is no longer
  served on public hostnames. `DEMO_EXTRA_DOMAIN` serves the demo app on a
  second hostname.

- Amazon SES email transport (`EMAIL_TRANSPORT=ses`, `EMAIL_FROM`,
  `AWS_REGION`). Credentials come from the standard AWS chain, so on EC2 the
  instance role is used and no access keys are stored. Gmail stays the
  production default.

### Changed

- **Emails to an app's users carry the app's name** in the subject and the text, and
  say at the end that SentinelAuth sends them.
- **Setup mistakes say what is wrong.** A wrong key or an address that isn't allowed
  showed as "Failed to fetch"; now the app shows the reason and where to fix it. SDK
  0.5.0 also says when the server can't be reached, and gives up after 30 seconds.
- Production hardening: Caddy sends security headers on every site (HSTS,
  `X-Frame-Options: DENY` and `frame-ancestors 'none'` against clickjacking,
  `nosniff`, a strict referrer policy) and drops `Server` and
  `X-Powered-By`. The API, dashboard, reference app and AI engine containers
  run as unprivileged users instead of root.

- The production dashboard calls the API through its own origin
  (`https://<dashboard>/_api`), and with `COOKIE_DOMAIN` empty its
  `dashboard_session` cookie is host-only. Before, the cookie was scoped to
  the parent domain, so every sibling subdomain (such as the demo app)
  received the dashboard admin's session.
- Dashboard and end-user logins report "email not verified" only after a
  correct password, so the message can't be used to find accounts.

- Email settings for the transport not in use may be left empty; empty values
  count as unset instead of failing validation.

### Added

- Terms of Service and Privacy Policy pages on the dashboard site, linked
  from the footer, the signup form and the demo app. Facts they state
  (operator, contact, jurisdiction, retention) live in `dashboard/lib/legal.ts`.
- A Contact page (support email, GitHub issues, private vulnerability
  reports) and an optional Status link in the footer, Contact and Terms. Public
  links live in `dashboard/lib/site.ts`; links set to null stay hidden.
- A daily data-retention job: security-log entries and remembered devices are
  deleted after `RISK_LOG_RETENTION_DAYS` (default 365), and expired
  sessions, dashboard sessions and one-time codes are purged.

### Changed

- The SentinelAuth logo (a keyhole inside a risk gauge) in `brand/`, as SVG
  and PNG, and in the dashboard: browser-tab and home-screen icons, and the
  mark beside the name in the site header, footer, sign-in page and app
  sidebar.
- The About and Contact pages say who runs SentinelAuth now, and the contact
  address is `support@sentinelauth.org`. The Privacy Policy names Namecheap, which
  passes that mail on.

### Fixed

- **Signing out with the SDK works on a Node 18 server.** That version has no
  `CustomEvent`, so `logout()` threw after ending the session, and `onAuthChange`
  never fired. Needs SDK 0.6.0.
- **Two addresses in the same area no longer look like impossible travel**, such as
  home Wi-Fi and then mobile data. IP addresses are located only roughly, so the
  first 100 km between two sign-ins don't count. This also covers mobile addresses
  that can only be placed in a country, not in a city. The risk check API does the same.
- An emailed sign-in code works for 10 minutes, as the email says. The sign-in it
  was for ended after 5.
- The code step says that the sign-in looked unusual and that the account isn't
  locked.
- The README and the website no longer say that row-level security covers every
  query. It covers the main sign-in queries.
- The setup command in the quickstart and the dashboard uses the API's public
  address. It named one that only worked inside the server.
- **One slow outside service no longer holds up everyone's sign-ins.** The risk
  engine, the email provider and the breached-password check are called without
  keeping a database connection busy.
- "Too many requests" answers say how long to wait, in the same shape as every
  other error, and the dashboard shows that text.
- The dashboard shows an error page when the API can't be reached, instead of
  sending people to the sign-in page, and its "Try again" button works.
- Restarting the API finishes running requests and unsent emails first.
- The API no longer goes down when its database restarts or a connection to it
  breaks. Only the requests waiting for the database at that moment fail.
- Self-hosting: replacing the containers takes a few seconds instead of about 20,
  and the database always gets the time it needs to stop. Needs Docker 25 or
  newer. `deploy/README.md` now also covers restoring a backup, a changed
  `Caddyfile` and disk space.
- Times are right when the database server is not set to UTC, and the security
  log stays fast with millions of rows (migration `0017`).
- `/ping` is gone; use `/health`.
- **Dashboard logins are blocked after repeated wrong passwords.** 20 wrong
  passwords from one address within 10 minutes block its dashboard logins for 30
  minutes, as sign-ins to apps already were. The two are counted apart. The owner
  can still sign in from another address.
- **One script can no longer sign up thousands of people.** Every sign-up sends
  an email, and the only limit was two a second per address. One address can now
  create 100 accounts at once and then 100 an hour in customers' apps, and one app
  1,000 and then 1,000 an hour. For new SentinelAuth accounts it is 20 and then 20
  an hour. A blocked sign-up answers `429` with `RATE_LIMITED` and `Retry-After`.
- The Refund Policy says buyers can also ask Paddle at paddle.net.
- Links to the dashboard site now show a preview image, title and description
  when shared. Self-hosting: `NEXT_PUBLIC_SITE_URL` sets the site's address; the
  production compose file fills it in.
- The demo app falls back to its old key when the publishable key is empty,
  instead of saying it isn't configured.
- Privacy page: emails are sent through Amazon SES; Gmail is only our support
  inbox.
- Self-hosting: `SITE_DOMAINS` shows the website (home, pricing, quickstart,
  legal pages) on the bare domain (and `www`). Signing in stays on
  `DASHBOARD_DOMAIN`.
- A dashboard session cookie left on the parent domain (from an earlier
  `COOKIE_DOMAIN`) no longer locks the admin out. The API accepts the first
  valid one of several `dashboard_session` cookies, login deletes the
  parent-domain copy, and logout works without a valid session, revoking
  every session presented and clearing both copies.

- Login for an unknown email now runs the same password check as a wrong
  password, so response time no longer reveals which emails are registered
  (dashboard and end-user logins).
- The reference app shows the real two-factor status from the API instead of
  a per-browser hint, so it matches across devices and domains.

- Two-factor codes are accepted for one step (30 seconds) either side of the
  current one. Before, a code typed as it changed, or from a phone whose clock
  was slightly off, was refused.
- An app name of only spaces is no longer accepted at registration.
- Sign-in audit events (`login_success`, `mfa_triggered`, `mfa_success`) now
  store the login's coordinates in `risk_logs.geo_lat` and `geo_lng`; before,
  they were only inside the event's `features`.

- **Dashboard layout and usability.** The sidebar stays in place while the page
  scrolls, becomes a slide-in menu on phones and tablets, and highlights only
  the current page. Every page fits a phone. Error and warning text shows in its
  colour again. Settings load before they can be edited, so a failed load can no
  longer lead to saving an empty origins list, and unsaved changes show a bar
  with Save and Discard. Filtering and paging keep the table on screen.

- The dashboard, reference app and sample app self-host their fonts
  (`next/font/local`, SIL Open Font License), so builds no longer fail when
  Google Fonts doesn't respond.

- The dashboard site shows its own fonts (Space Grotesk, Inter, JetBrains Mono)
  instead of the visitor's system font.

## @sentinelauth/sdk and @sentinelauth/react 0.4.0 — 2026-12-23

### Added

- Bot check on sign-ups: the sign-up component shows Cloudflare Turnstile when
  the app has it turned on. It stays hidden unless Cloudflare wants a click.
- `register()` takes `{ botCheckToken }` as a third argument, and
  `getSignInProviders()` returns `turnstileSiteKey`, for your own forms. A
  refused sign-up throws an error with the code `BOT_CHECK_FAILED`.
- The SDK reports its version when a sign-in or sign-up form opens, at sign-in
  and at sign-up, so that the dashboard can warn about features it doesn't
  support.

## @sentinelauth/sdk and @sentinelauth/react 0.3.0 — 2026-12-23

### Deprecated

- The `apiKey` option and provider prop. Use `publishableKey` with your `pk_…`
  key. `apiKey` still works, with a console warning.

### Added

- `publishableKey` in the SDK config and `<SentinelAuthProvider>`. The SDK
  warns when it is given a secret key in a browser.
- Sign in with Google: "Continue with Google" appears in the sign-in component
  when the app has it turned on. For your own button: `getSignInProviders()`,
  `signInWithGoogle()`, `hasOAuthCallback()` and `handleOAuthCallback()` in the
  SDK; all but `hasOAuthCallback()` are also in `useSentinelAuth()`.
- `getMfaStatus()` in the SDK and `useSentinelAuth()`: whether the signed-in
  user has two-factor authentication on, and whether they have a password.
- "Send a new code" in the sign-up component. Signing in before the email is
  confirmed now asks for the emailed code and then finishes signing in.
- `verifyEmail()` takes the password the person just typed, which becomes the
  account's password. `login()` throws `EMAIL_NOT_VERIFIED` when a code was sent.
- READMEs: verifying access tokens on a backend with the JWKS URL.

### Changed

- Stored sessions move over when the key changes, so switching to the
  publishable key, or rolling it, doesn't sign users out.
- `<sentinel-auth-mfa-disable>` asks only for the authenticator code when the
  account has no password (created through Google).
- FingerprintJS's usage statistics are off, so visitors' browsers no longer
  send occasional requests to its servers.

### Fixed

- The sign-in component's "Forgot password?" link no longer fills with the
  button colour on hover.

## @sentinelauth/sdk and @sentinelauth/react 0.2.0 — 2026-12-13

### Breaking changes

- Removed the client-selected `tokenTransport` option from the SDK and the
  `SentinelAuthProvider` props. Each tenant chooses its transport in the
  dashboard, and every auth response describes it, so the SDK adapts on its
  own.
- Removed `tokenTransport` from the `useSentinelAuth()` return value. Use
  `getTransportState()` to inspect the effective transport.

### Added

- `useAuth()` (`status`, `user`, `isSignedIn`, `signOut`, `getToken`),
  `<SignedIn>`, `<SignedOut>` and `<RequireAuth>` in the React package.
- `appearance` prop on the provider and every component, mapped to the
  `--sentinel-*` CSS variables; components accept `className` and `style`.
- SDK: `getUser()`, `isAuthenticated()`, `onAuthChange()`, the `auth-change`
  event, `getValidAccessToken()` (refreshes shortly before expiry) and
  `getTransportState()`.
- Body and cookie refresh-token transports, with a silent move of a stored
  body token to the cookie when a tenant switches to cookie mode.
- `SentinelAuthLoginFlow` `onForgotPassword`; logout button `label`.
- The React bundle is marked `"use client"`, so Next.js server layouts can
  render the provider directly.

### Changed

- The MFA step says where the code is: "we emailed you a code" or "open your
  authenticator app" (the API now returns `mfaMethod`).
- MFA setup starts on a "Set up authenticator app" button instead of an
  empty QR code.
- One-time-code inputs accept autofill and fast typing.
- `@sentinelauth/types` is bundled into the SDK: one package to install. The
  separate `@sentinelauth/types` package is no longer needed.

### Fixed

- Reconciled the cookie and body transport state, and kept the previous
  cookie host until a reverse migration is confirmed.
- Preserved refresh-token state on network and 5xx failures; only 401 and 403
  refresh responses end the session.
- Login resolves once the tokens are stored, without waiting for the
  transport migration requests.
- Late cross-tab refresh messages no longer restore an obsolete token to
  shared storage.
- `<sentinel-auth-mfa-disable>` recognises the API's "Invalid Password!"
  message, so a wrong password marks the password field instead of clearing
  the code boxes.

## Platform — 2026-12-13

### Added

- Per-tenant refresh-token transport: body mode by default, HttpOnly cookie
  mode on a verified custom domain. Custom-domain claim, TXT/CNAME/HTTPS
  verification, a 6-hour recheck job and `GET /internal/domain-allowed` for
  the edge proxy's on-demand TLS.
- Risk model `xgboost-v2`: 12 input fields, 9 monotonic features (adds recent
  failed attempts, dormancy and login history), trained on 60,000 overlapping
  synthetic samples. Hour familiarity is now relative to the user's busiest
  hour and blended toward 0.5 for new users.
- Complete risk logs: every scored event records `score_source`,
  `model_version` and `risk_threshold`; MFA-completed sign-ins write a scored
  `login_success`; `login_failed` carries a reason; `logout`,
  `user_registered`, `email_verified`, `settings_updated` and
  `refresh_token_reuse_detected` are recorded.
- Dashboard audit-log filters (event types, user, IP prefix, minimum risk, MFA,
  dates) with expandable entry details, `GET /dashboard/audit-logs/event-types`,
  and a 7/30/90-day overview backed by `GET /dashboard/analytics/overview`.
- Docker images for the API, AI engine, dashboard and reference app, a
  full-stack compose file and a production stack behind Caddy.
- CI covers every package: lint, format check, API tests on PostgreSQL 15 and
  Redis 7, type check of all packages, SDK and React tests, dashboard and
  reference-app builds, and AI tests against a freshly trained model.
- Contributor guide, security policy, issue and pull request templates, and a
  `staging` integration branch.

### Changed

- End-users must sign in again after their tenant changes transport mode.

### Fixed

- Closed a custom-domain DNS rebinding gap by validating resolved addresses
  inside the HTTPS probe's connect-time lookup, adding `198.18.0.0/15` to the
  probe block list, and enforcing a five-second total probe deadline.
- MFA fallback codes sent by email at login now come from `crypto.randomInt`
  instead of `Math.random`.
