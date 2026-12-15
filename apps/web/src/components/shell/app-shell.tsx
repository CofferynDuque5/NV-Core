import * as React from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Lock } from "lucide-react";

import { Sidebar } from "./sidebar";
import { MobileNav } from "./mobile-nav";
import { MobileTabBar } from "./mobile-tab-bar";
import { NoticeAlerts } from "./notice-alerts";
import { Topbar } from "./topbar";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { NotificationsPanel } from "./notifications-panel";
import { ComposeWizard } from "@/components/overlays/compose-wizard";
import { EntityDrawer } from "@/components/overlays/entity-drawer";
import { FeedbackDialog } from "@/components/overlays/feedback-dialog";
import { TourOverlay } from "@/components/overlays/tour-overlay";
import { AuthGate } from "@/components/auth/auth-gate";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { useServices } from "@/hooks/use-services";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useAuthStore } from "@/stores/auth-store";
import { isBackendConfigured } from "@/lib/env";
import { useAccess } from "@/hooks/use-domain-data";
import { PlanLock, PlanUpgrade, TrialBanner } from "@/components/access/plan-access";
import { usePlanLocks } from "@/hooks/use-plan-locks";
import { DemoBanner } from "@/components/access/demo-banner";
import { SendConfirmAlerts } from "./send-confirm-alerts";
import { InboxAlerts } from "./inbox-alerts";
import { useActivityPing } from "@/hooks/use-activity-ping";

export function AppShell({ children }: { children: React.ReactNode }) {
  const [switcherOpen, setSwitcherOpen] = React.useState(false);
  const navigate = useNavigate();
  const services = useServices();
  const setWorkspaces = useWorkspaceStore((s) => s.setWorkspaces);
  const { workspace: routeSlug } = useParams<{ workspace?: string }>();
  const authStatus = useAuthStore((s) => s.status);
  const memberships = useAuthStore((s) => s.memberships);
  const { pathname } = useLocation();

  // Who uses the panel, from where and for how long (super-admin view).
  useActivityPing(isBackendConfigured() && authStatus === "authenticated");

  // A new page starts at the top, not where the previous one was scrolled.
  React.useEffect(() => {
    window.scrollTo(0, 0);
    document.getElementById("main-content")?.scrollTo?.(0, 0);
  }, [pathname]);

  // A logged-in user who isn't a member of the workspace in the URL would get a
  // 403 on every data call ("Algo salió mal" everywhere). Show a clear access
  // message instead. Only applies with the real backend + once authenticated.
  const noAccess =
    isBackendConfigured() &&
    authStatus === "authenticated" &&
    Boolean(routeSlug) &&
    !memberships.some((m) => m.workspaceSlug === routeSlug);

  // Free trial of a customer brand: a banner while it lasts, then a lock
  // screen with how to pay. The platform admin is never locked out.
  const superAdmin = useAuthStore((s) => s.superAdmin);
  const role = memberships.find((m) => m.workspaceSlug === routeSlug)?.role;
  const access = useAccess(routeSlug, isBackendConfigured() && authStatus === "authenticated" && !noAccess);
  const locked = access.data?.state === "expired" && !superAdmin;
  const canPay = role === "Owner" || role === "Admin";
  // A Pro-only module opened on the Básico plan shows how to upgrade instead.
  const locks = usePlanLocks(noAccess ? undefined : routeSlug);
  const lockedModule = locks.find((m) => pathname === `/w/${routeSlug}/${m}` || pathname.startsWith(`/w/${routeSlug}/${m}/`));

  // Hydrate the workspace list (config + user-created) once signed in: asking
  // before the session is restored answers 401 and leaves the list empty.
  React.useEffect(() => {
    if (isBackendConfigured() && authStatus !== "authenticated") return;
    let active = true;
    services.workspaces
      .list()
      .then((ws) => {
        if (active) setWorkspaces(ws);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [services, setWorkspaces, authStatus]);

  return (
    <AuthGate>
      <div className="bg-canvas text-ink flex min-h-screen w-full">
        {/* Skip link (WCAG 2.4.1): hidden until focused. */}
        <a
          href="#main-content"
          className="focus:bg-brand sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
        >
          Saltar al contenido
        </a>
        {/* Navigation chrome stays off printed reports (e.g. Analytics → PDF). */}
        <div className="contents print:hidden">
          <Sidebar onOpenSwitcher={() => setSwitcherOpen(true)} />
          <MobileNav onOpenSwitcher={() => setSwitcherOpen(true)} />
          {routeSlug && !noAccess ? <MobileTabBar /> : null}
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="contents print:hidden">
            <Topbar />
          </div>
          <main
            id="main-content"
            tabIndex={-1}
            className="nv-bottom-safe min-w-0 flex-1 px-4 pt-5 outline-none sm:px-6 sm:pt-6 lg:px-8"
          >
            <div className="animate-fadein mx-auto w-full max-w-[1400px]">
              {noAccess ? (
                <div className="grid min-h-[60vh] place-items-center">
                  <EmptyState
                    icon={Lock}
                    title={
                      memberships.length > 0
                        ? "No tienes acceso a este workspace"
                        : "Crea tu primer workspace"
                    }
                    description={
                      memberships.length > 0
                        ? "Tu cuenta no es miembro de este workspace. Cambia a uno de los tuyos."
                        : "Aún no tienes ningún workspace. Crea el tuyo en unos segundos para empezar."
                    }
                    action={
                      memberships.length > 0 ? (
                        <Button size="sm" onClick={() => setSwitcherOpen(true)}>
                          Cambiar de workspace
                        </Button>
                      ) : (
                        <Button size="sm" onClick={() => navigate("/onboarding")}>
                          Crear mi workspace
                        </Button>
                      )
                    }
                  />
                </div>
              ) : locked && routeSlug && access.data ? (
                <PlanLock slug={routeSlug} access={access.data} canPay={canPay} />
              ) : (
                <>
                  <DemoBanner />
                  {routeSlug && access.data ? (
                    <TrialBanner slug={routeSlug} access={access.data} canPay={canPay} />
                  ) : null}
                  {lockedModule && routeSlug ? <PlanUpgrade slug={routeSlug} feature={lockedModule} /> : children}
                </>
              )}
            </div>
          </main>
        </div>

        {/* Global overlays */}
        <WorkspaceSwitcher open={switcherOpen} onOpenChange={setSwitcherOpen} />
        <NotificationsPanel />
        <SendConfirmAlerts />
        {isBackendConfigured() && authStatus === "authenticated" && routeSlug ? <NoticeAlerts /> : null}
        {isBackendConfigured() && authStatus === "authenticated" ? <InboxAlerts /> : null}
        <ComposeWizard />
        <EntityDrawer />
        <FeedbackDialog />
        <TourOverlay />
      </div>
    </AuthGate>
  );
}
