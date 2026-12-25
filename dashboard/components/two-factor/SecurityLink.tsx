"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { errorText, openSecurityLink } from "@/lib/api";

const DONE = {
  frozen: {
    title: "The account is frozen",
    user: "Nobody can sign in to it now, you included. Contact the support of the app it belongs to: they check who you are and give it back to you.",
    customer:
      "Nobody can sign in to your dashboard now, you included. Your app and its users aren't affected. Contact us, and we'll check who you are and give it back to you.",
  },
  cancelled: {
    title: "The request was stopped",
    user: "Nothing changed. Two-factor authentication stays on.",
    customer:
      "Nothing changed. Two-factor authentication stays on. If you didn't make the request, choose a new password as well.",
  },
};

/**
 * What a link in our emails opens. Opening it does nothing yet, because mail
 * programs open links by themselves to check them: only the button does. The
 * token is behind the "#", which browsers don't send to any server.
 */
export function SecurityLink() {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ title: string; text: string } | null>(
    null
  );

  useEffect(() => {
    const read = () => {
      const fromLink = window.location.hash.slice(1);
      // Not left in the address bar or the browser's history.
      window.history.replaceState(null, "", window.location.pathname);
      setToken((current) => fromLink || current || "");
      if (fromLink) setDone(null);
    };
    read();
    // Another link opened in the same tab doesn't load the page again.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  if (token === null) return null;

  if (done) {
    return (
      <div className="space-y-2" role="status">
        <h1 className="text-display-lg">{done.title}</h1>
        <p className="text-body text-[var(--color-text-secondary)]">
          {done.text}
        </p>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="space-y-2">
        <h1 className="text-display-lg">This link is incomplete</h1>
        <p className="text-body text-[var(--color-text-secondary)]">
          Open it again from the email.
        </p>
      </div>
    );
  }

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const { result, kind } = await openSecurityLink(token);
      setDone({ title: DONE[result].title, text: DONE[result][kind] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="space-y-2">
        <h1 className="text-display-lg">Wasn&apos;t it you?</h1>
        <p className="text-body text-[var(--color-text-secondary)]">
          Confirm that you didn&apos;t do what the email says. We then stop it,
          and everyone who is signed in to the account is signed out if someone
          changed its phone.
        </p>
        <p className="text-body text-[var(--color-text-secondary)]">
          If it was you, just close this page.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}
      <Button
        variant="danger"
        className="w-full"
        disabled={busy}
        onClick={() => void confirm()}
      >
        {busy ? "Stopping it…" : "This wasn't me"}
      </Button>
    </>
  );
}
