"use client";

import { useEffect } from "react";
import { PlainTitle } from "@/components/shell/PlainPage";
import { Button } from "@/components/ui/Button";

export default function AuthError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert">
      <PlainTitle title="Something went wrong">
        This page hit an unexpected error. Try again, or come back later.
      </PlainTitle>
      <Button variant="secondary" className="w-full" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
