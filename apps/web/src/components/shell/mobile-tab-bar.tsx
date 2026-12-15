import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Home, Inbox, LayoutGrid, Megaphone, Users } from "lucide-react";

import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";
import { useWorkspace } from "@/hooks/use-workspace";
import { useServices } from "@/hooks/use-services";
import { isBackendConfigured } from "@/lib/env";

/** The four places used most on a phone, plus «Menú» for everything else. */
export const MOBILE_TABS = [
  { module: "dashboard", label: "Inicio", icon: Home },
  { module: "inbox", label: "Inbox", icon: Inbox },
  { module: "campanas", label: "Campañas", icon: Megaphone },
  { module: "contactos", label: "Contactos", icon: Users },
] as const;

/** «9+» past nine so the badge never grows wider than the icon. */
export function badgeCount(n: number): string {
  return n > 9 ? "9+" : String(n);
}

/**
 * Bottom menu on phones (hidden from 1024 px up, where the sidebar shows):
 * one tap to the main sections instead of opening the side menu every time.
 */
export function MobileTabBar() {
  const ws = useWorkspace();
  const { pathname } = useLocation();
  const openMenu = useUiStore((s) => s.setMobileNavOpen);
  const menuOpen = useUiStore((s) => s.mobileNavOpen);
  const svc = useServices();
  // Same query (and cache) as the Inbox alerts: no extra request.
  const pulse = useQuery({
    queryKey: [ws.slug, "inbox", "pulse"],
    queryFn: () => svc.inbox.pulse(ws.slug),
    enabled: Boolean(ws.slug) && isBackendConfigured(),
    refetchInterval: 10_000,
    retry: false,
  });
  const unread = pulse.data?.unread ?? 0;

  return (
    <nav
      aria-label="Menú principal"
      data-testid="mobile-tab-bar"
      className="border-line bg-canvas/95 fixed inset-x-0 bottom-0 z-30 border-t backdrop-blur print:hidden lg:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="mx-auto grid h-16 max-w-lg grid-cols-5">
        {MOBILE_TABS.map((t) => {
          const href = `/w/${ws.slug}/${t.module}`;
          const active = pathname === href || pathname.startsWith(`${href}/`);
          const Icon = t.icon;
          return (
            <li key={t.module}>
              <Link
                to={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
                  active ? "text-brand" : "text-ink-muted active:text-ink",
                )}
              >
                <span className="relative">
                  <Icon className="size-[22px]" aria-hidden />
                  {t.module === "inbox" && unread > 0 ? (
                    <span
                      className="bg-state-danger absolute -right-2.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-bold leading-none text-white"
                      aria-label={`${unread} sin leer`}
                    >
                      {badgeCount(unread)}
                    </span>
                  ) : null}
                </span>
                {t.label}
              </Link>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            onClick={() => openMenu(true)}
            aria-expanded={menuOpen}
            className={cn(
              "flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
              menuOpen ? "text-brand" : "text-ink-muted active:text-ink",
            )}
          >
            <LayoutGrid className="size-[22px]" aria-hidden />
            Menú
          </button>
        </li>
      </ul>
    </nav>
  );
}
