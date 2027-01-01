import { CountVisit } from "@/components/marketing/CountVisit";
import { PlainPage } from "@/components/shell/PlainPage";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <CountVisit />
      <PlainPage>{children}</PlainPage>
    </>
  );
}
