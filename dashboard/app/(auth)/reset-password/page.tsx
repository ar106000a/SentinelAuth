import type { Metadata } from "next";
import { Suspense } from "react";
import { ResetPasswordPageContent } from "./ResetPasswordPageContent";

export const metadata: Metadata = { title: "New password · SentinelAuth" };

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordPageContent />
    </Suspense>
  );
}
