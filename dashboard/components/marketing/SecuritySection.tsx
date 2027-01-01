"use client";

import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import { gsap, prefersReducedMotion } from "@/lib/gsap";
import { Card } from "@/components/ui/Card";

// Only what the code does today, not targets: each line can be checked in the
// repository (api/src/utils/crypto.ts, utils/jwt.ts, services/hibp.service.ts).
const FACTS = [
  {
    value: "Argon2id",
    label: "Passwords are stored only as salted Argon2id hashes",
  },
  {
    value: "RS256",
    label:
      "Your backend checks tokens with your app's public key, so there is no shared secret",
  },
  {
    value: "Leak check",
    label: "New passwords are checked against known data breaches",
  },
  {
    value: "MIT",
    label: "The code is open source, so you can read how all of this works",
  },
];

export function SecuritySection({ inBeta }: { inBeta: boolean }) {
  const sectionRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      gsap.from(".security-stat", {
        opacity: 0,
        y: 16,
        duration: 0.4,
        stagger: 0.08,
        ease: "power2.out",
        scrollTrigger: {
          trigger: sectionRef.current,
          start: "top 80%",
          once: true,
        },
      });
    },
    { scope: sectionRef }
  );

  return (
    <section
      id="security"
      ref={sectionRef}
      className="border-y border-[var(--color-border)] bg-[var(--color-surface)]"
    >
      <div className="mx-auto max-w-6xl px-6 py-20">
        <div className="mb-10 max-w-xl">
          <h2 className="text-display-lg">
            Security you can check in the code
          </h2>
          <p className="text-body mt-3 text-[var(--color-text-secondary)]">
            {inBeta &&
              "SentinelAuth is still in beta and comes without an uptime guarantee. "}
            This is what it does today, and every line of it is in the public
            repository.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FACTS.map((fact) => (
            <Card key={fact.label} className="security-stat p-5">
              <p className="text-data text-2xl text-[var(--color-text-primary)]">
                {fact.value}
              </p>
              <p className="text-caption mt-2">{fact.label}</p>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
