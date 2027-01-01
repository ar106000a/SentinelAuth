import { PlainPage } from "@/components/shell/PlainPage";

export default function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="app-shell">
      <PlainPage wide>{children}</PlainPage>
    </div>
  );
}
