"use client";

import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

export default function AppError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Card role="alert" className="max-w-sm space-y-4 p-8 text-center">
        <AlertTriangle
          className="mx-auto h-6 w-6 text-[var(--color-danger)]"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <h1 className="text-heading">This page couldn&apos;t load</h1>
          <p className="text-caption">
            Something failed on our side or your connection dropped. Your app
            and its users aren&apos;t affected by this page.
          </p>
        </div>
        {/* Next's reset() only draws the same failed page again. */}
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </Card>
    </div>
  );
}
