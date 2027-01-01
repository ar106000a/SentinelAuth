import type { Metadata } from "next";
import Link from "next/link";
import {
  GuideSections,
  type GuideSection,
} from "@/components/marketing/GuideSections";

export const metadata: Metadata = {
  title: "When a real user looks risky · SentinelAuth",
  description:
    "What SentinelAuth does when your users travel, use a VPN, change phones, share an office or wait for a code, and when its risk engine is down.",
  alternates: { canonical: "/edge-cases" },
};

const sections: GuideSection[] = [
  {
    id: "vpn",
    title: "VPNs",
    body: (
      <>
        <p>
          Connecting to a VPN in another country looks like impossible travel:
          two places, and too little time between the sign-ins to fly there. At
          the default threshold that asks for a code, also on a device we know.
          Switching the VPN off again is the same jump back.
        </p>
        <p>
          A VPN that stays on, or one in the same city, changes nothing. We
          don&apos;t keep a list of VPN addresses, and using one isn&apos;t a
          signal in itself.
        </p>
      </>
    ),
  },
  {
    id: "travel",
    title: "Travel",
    body: (
      <>
        <p>
          We compare the distance to the last sign-in with the time since then.
          A trip that a plane can make isn&apos;t impossible travel, so someone
          who lands and opens your app on their own phone is normally let
          through. A new device at the new place can need a code.
        </p>
        <p>
          IP addresses are located roughly, so we leave out the first 100 km.
          When all we know about an address is its country, we don&apos;t
          measure distances inside that country.
        </p>
      </>
    ),
  },
  {
    id: "new-device",
    title: "New phones and browsers",
    body: (
      <>
        <p>
          A new device at a usual time and place is normally let through. It
          counts together with other things: an unusual hour, a far-away place
          or wrong passwords just before.
        </p>
        <p>
          On websites we recognise a browser by its properties, not by a cookie.
          Clearing cookies doesn&apos;t make it new, but a big browser or system
          update can. Browsers that block this are treated as unrecognised after
          several wrong passwords, and otherwise not held back.
        </p>
        <p>
          Someone with an authenticator app who lost their phone signs in with a
          recovery code. Without those, you reset their two-factor under{" "}
          <strong>Users</strong> in the dashboard.
        </p>
      </>
    ),
  },
  {
    id: "offices",
    title: "Shared offices, schools and mobile networks",
    body: (
      <>
        <p>
          Many people behind one address is normal and doesn&apos;t raise
          anyone&apos;s risk. Each user is compared only with their own earlier
          sign-ins.
        </p>
        <p>
          What an address does share is the limit on wrong passwords. After many
          of them in a few minutes, sign-ins from that address stop for half an
          hour (error <code>RATE_LIMITED</code>, with a <code>Retry-After</code>{" "}
          header). Someone&apos;s own typos stop counting once they get in.
        </p>
        <p>
          If your own server calls the API, pass on each visitor&apos;s address
          with the secret key. Otherwise all your users look like one. The{" "}
          <Link href="/quickstart">Next.js package</Link> does this for you.
        </p>
      </>
    ),
  },
  {
    id: "hours",
    title: "Night shifts and irregular hours",
    body: (
      <>
        <p>
          There are no &quot;bad&quot; hours. We learn each user&apos;s own, and
          until about ten sign-ins they count for less. Someone who signs in at
          all times of day has no unusual hour.
        </p>
        <p>
          An unusual hour alone doesn&apos;t reach the default threshold.
          Together with a new device it can.
        </p>
      </>
    ),
  },
  {
    id: "first-sign-in",
    title: "First sign-ins, and people who come back after months",
    body: (
      <p>
        A first sign-in has nothing to be compared with and gets a low score.
        Coming back after a long time on a known device is normally fine; on a
        new device and at an unusual hour it can need a code.
      </p>
    ),
  },
  {
    id: "slow-email",
    title: "Codes that arrive late",
    body: (
      <>
        <p>
          A code works for 10 minutes. &quot;Send a new code&quot; can be used
          twice for each sign-in, and the earlier codes of that sign-in keep
          working, so it doesn&apos;t matter which email arrives first. After
          five wrong codes the sign-in starts again.
        </p>
        <p>
          The emails carry your app&apos;s name and come from SentinelAuth. If
          your users don&apos;t get them, have them look in spam, and{" "}
          <Link href="/contact">tell us</Link>.
        </p>
      </>
    ),
  },
  {
    id: "engine-down",
    title: "When our risk engine is down",
    body: (
      <>
        <p>
          Passwords, codes and sessions don&apos;t need it. Only the score is
          missing, and you choose what happens then, under{" "}
          <strong>Settings → Risk</strong>:
        </p>
        <ul>
          <li>
            <strong>Fail open</strong> (the default): the sign-in counts as 0.5.
            With a threshold above that, people get in as usual. Users with
            two-factor on still need their code.
          </li>
          <li>
            <strong>Fail closed</strong>: the sign-in counts as 1, so everyone
            needs a code. Nobody is locked out, but every sign-in sends an
            email.
          </li>
        </ul>
        <p>
          Either way, the limits on wrong passwords still hold, and the audit
          log marks these sign-ins as not scored by the model.
        </p>
      </>
    ),
  },
  {
    id: "too-many",
    title: "Too many people are asked for a code",
    body: (
      <>
        <p>
          Open the sign-in under <strong>Audit logs</strong>: it shows the score
          and what was unusual. If it is always the same harmless thing, raise
          the threshold a little under <strong>Settings → Risk</strong>. The
          page shows how many of your recent sign-ins reached it.
        </p>
        <p>
          A risky sign-in is never refused for its score. The worst case is a
          code by email or from the user&apos;s app.
        </p>
      </>
    ),
  },
];

export default function EdgeCasesPage() {
  return (
    <article className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-caption uppercase tracking-wide">Guide</p>
      <h1 className="text-display-xl mt-2">When a real user looks risky</h1>
      <div className="legal-prose mt-4">
        <p>
          A risk score is a guess, and some of your users will do things that
          look like an attack. This is what happens to them. It assumes the
          default threshold of 0.7; a lower one asks for codes more often.
        </p>
        <p>
          Keep your own login and only ask us for a score? See{" "}
          <Link href="/risk-check">the risk check API</Link>.
        </p>
      </div>
      <GuideSections sections={sections} />
    </article>
  );
}
