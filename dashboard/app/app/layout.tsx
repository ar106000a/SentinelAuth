import { NavigationProvider } from "@/lib/navigation";
import { Sidebar } from "@/components/shell/Sidebar";
import { Topbar } from "@/components/shell/Topbar";
import { requireDashboardSession } from "@/lib/dashboard-session";

export default async function DashboardShellLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireDashboardSession();

  return (
    <NavigationProvider>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-[var(--radius-sm)] focus:bg-[var(--color-text-primary)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--color-base)]"
      >
        Skip to main content
      </a>
      <div className="app-shell flex min-h-screen bg-[var(--color-base)]">
        <Sidebar plan={session.plan} isOwner={session.isOwner} />
        {/* min-w-0 lets wide tables scroll inside the page, not stretch it. */}
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar
            tenantName={session.tenantName}
            plan={session.plan}
            isOwner={session.isOwner}
          />
          <main
            id="main-content"
            className="w-full max-w-[77.5rem] flex-1 px-4 pb-14 pt-5 sm:px-6 lg:px-8 lg:pt-7"
          >
            {children}
          </main>
        </div>
      </div>
    </NavigationProvider>
  );
}
