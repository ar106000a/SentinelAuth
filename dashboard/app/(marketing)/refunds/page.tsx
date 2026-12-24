import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/marketing/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Refund Policy · SentinelAuth",
  description: "Refunds and cancelling for SentinelAuth Pro.",
  alternates: { canonical: "/refunds" },
};

const mail = (
  <a href={`mailto:${LEGAL.CONTACT_EMAIL}`}>{LEGAL.CONTACT_EMAIL}</a>
);

const sections: LegalSection[] = [
  {
    id: "refunds",
    title: "Refunds",
    body: (
      <>
        <p>
          If Pro isn&apos;t right for you, ask within {LEGAL.REFUND_DAYS} days
          of a payment and we refund that payment in full. You don&apos;t have
          to give a reason. This covers your first payment and every renewal.
        </p>
        <p>
          The one exception is extra emails, which you can turn on yourself on
          Pro. Emails that were already sent aren&apos;t refunded, unless we
          counted or charged them wrongly. If your bill includes them, we refund
          the rest of it.
        </p>
        <p>
          After {LEGAL.REFUND_DAYS} days payments aren&apos;t refunded, unless
          the service didn&apos;t work as described or the law where you live
          gives you more. Nothing here limits those rights.
        </p>
      </>
    ),
  },
  {
    id: "how-to-ask",
    title: "How to ask",
    body: (
      <p>
        Write to {mail} from your account&apos;s email address, reply to your
        Paddle receipt, or ask Paddle directly at{" "}
        <a href="https://paddle.net">paddle.net</a>. Paddle, which sells Pro and
        takes the payment, sends the money back to the card or account you paid
        with. A refunded subscription is cancelled and your app moves to the
        Free plan.
      </p>
    ),
  },
  {
    id: "cancelling",
    title: "Cancelling",
    body: (
      <p>
        Cancel at any time in the dashboard under Usage, Manage subscription.
        Pro stays on until the end of the month you paid for, then your app
        moves to the Free plan. Nothing more is charged, apart from extra emails
        you already used, which are charged when you cancel. See also the{" "}
        <Link href="/terms#fees">fees section of the Terms</Link>.
      </p>
    ),
  },
];

export default function RefundsPage() {
  return (
    <LegalPage
      title="Refund Policy"
      summary={
        <ul>
          <li>
            Full refund if you ask within {LEGAL.REFUND_DAYS} days of a payment.
          </li>
          <li>Extra emails you already sent aren&apos;t refunded.</li>
          <li>Cancel any time; Pro stays on until the paid month ends.</li>
          <li>The free beta and the Free plan cost nothing.</li>
        </ul>
      }
      sections={sections}
    />
  );
}
