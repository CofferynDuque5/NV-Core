
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Bell, CheckCircle2, ChevronRight, Info, XCircle } from "lucide-react";
import { simplifyNotice, type Notification } from "@nv/domain";

import { useUiStore } from "@/stores/ui-store";
import { useNotifications } from "@/hooks/use-domain-data";
import { useMarkNotificationRead, useMarkNotificationsRead } from "@/hooks/use-domain-mutations";
import { useWorkspace } from "@/hooks/use-workspace";
import { groupNotices, noticeLink } from "@/lib/notices";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/common/empty-state";
import { ListSkeleton } from "@/components/common/skeletons";
import { SendConfirmButtons } from "./send-confirm-buttons";
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const TYPE_ICON: Record<Notification["type"], { icon: typeof Info; cls: string; bar: string; tile: string }> = {
  info: { icon: Info, cls: "text-brand", bar: "bg-brand", tile: "bg-brand/15" },
  success: { icon: CheckCircle2, cls: "text-state-success", bar: "bg-state-success", tile: "bg-state-success/15" },
  warning: { icon: AlertTriangle, cls: "text-state-warning", bar: "bg-state-warning", tile: "bg-state-warning/15" },
  error: { icon: XCircle, cls: "text-state-danger", bar: "bg-state-danger", tile: "bg-state-danger/15" },
};

/** "hace 5 min", "hace 3 h", "12 oct". */
export function ago(iso: string, now = Date.now()): string {
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "ahora";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  if (h < 48) return "ayer";
  return new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short" });
}

export function NotificationsPanel() {
  const open = useUiStore((s) => s.notificationsOpen);
  const setOpen = useUiStore((s) => s.setNotificationsOpen);
  const query = useNotifications();
  const markRead = useMarkNotificationsRead();
  const markOne = useMarkNotificationRead();
  const navigate = useNavigate();
  const ws = useWorkspace();
  const [onlyUnread, setOnlyUnread] = React.useState(false);

  const items = query.data ?? [];
  const unread = items.filter((n) => !n.read).length;
  const hasUnread = unread > 0;
  const shown = onlyUnread ? items.filter((n) => !n.read) : items;
  const groups = groupNotices(shown);

  /** Tapping a notice marks it read and, when it has a page, goes there. */
  function openNotice(n: Notification) {
    if (!n.read) markOne.mutate(n.id);
    const to = noticeLink(n, ws.slug);
    if (to) {
      setOpen(false);
      navigate(to);
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="right" className="w-full sm:max-w-sm">
        <SheetHeader>
          {/* Room on the right for the sheet's close button. */}
          <div className="flex items-center justify-between gap-3 pr-8">
            <SheetTitle>
              Notificaciones
              {hasUnread ? <span className="ml-2 rounded-full bg-brand/15 px-2 py-0.5 text-xs text-brand">{unread}</span> : null}
            </SheetTitle>
            {hasUnread ? (
              <button
                type="button"
                onClick={() => markRead.mutate()}
                disabled={markRead.isPending}
                className="text-xs text-ink-muted transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                Marcar leídas
              </button>
            ) : null}
          </div>
          {items.length > 0 ? (
            <div className="mt-3 inline-flex rounded-lg border border-line-soft p-0.5 text-xs" role="group" aria-label="Filtrar notificaciones">
              {[
                { v: false, label: "Todas" },
                { v: true, label: `Sin leer${hasUnread ? ` (${unread})` : ""}` },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={onlyUnread === o.v}
                  onClick={() => setOnlyUnread(o.v)}
                  className={cn(
                    "rounded-md px-3 py-1 transition-colors",
                    onlyUnread === o.v ? "bg-panel-raised text-ink" : "text-ink-muted hover:text-ink",
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
          ) : null}
        </SheetHeader>
        <SheetBody>
          {query.isLoading ? (
            <ListSkeleton rows={4} />
          ) : query.isError ? (
            <EmptyState
              icon={Bell}
              title="No se pudieron cargar"
              description="Revisa tu conexión y vuelve a abrir el panel."
              compact
            />
          ) : shown.length === 0 ? (
            <EmptyState
              icon={Bell}
              title={onlyUnread ? "Todo al día" : "Sin notificaciones"}
              description={
                onlyUnread
                  ? "No tienes avisos sin leer."
                  : "Cuando ocurra algo importante en tu workspace aparecerá aquí."
              }
              compact
            />
          ) : (
            <div className="space-y-4">
              {groups.map((g) => (
                <section key={g.label} aria-label={g.label}>
                  <h3 className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-faint">{g.label}</h3>
                  <ul className="space-y-2">
                    {g.items.map((n) => {
                      const { icon: Icon, cls, bar, tile } = TYPE_ICON[n.type] ?? TYPE_ICON.info;
                      // A notice with its own buttons («Confirmar envío») isn't a tap target itself.
                      const hasButtons = n.actions?.type === "campaign-confirm";
                      const link = hasButtons ? null : noticeLink(n, ws.slug);
                      const interactive = !hasButtons && (Boolean(link) || !n.read);
                      return (
                        <li
                          key={n.id}
                          data-testid="notice-item"
                          className={cn(
                            "nv-panel animate-fadein relative overflow-hidden",
                            n.read ? "opacity-70" : "border-line-bright",
                          )}
                        >
                          {!n.read ? <span className={cn("absolute inset-y-0 left-0 w-1", bar)} aria-hidden /> : null}
                          <div
                            role={interactive ? "button" : undefined}
                            aria-label={interactive ? (link ? `Abrir: ${n.title}` : `Marcar como leída: ${n.title}`) : undefined}
                            tabIndex={interactive ? 0 : undefined}
                            onClick={interactive ? () => openNotice(n) : undefined}
                            onKeyDown={
                              interactive
                                ? (e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      openNotice(n);
                                    }
                                  }
                                : undefined
                            }
                            className={cn(
                              "flex items-start gap-3 p-3 pl-4",
                              interactive && "cursor-pointer transition-colors hover:bg-panel-raised",
                            )}
                          >
                            <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", tile)}>
                              <Icon className={cn("size-4", cls)} aria-hidden />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="break-words text-sm font-medium text-ink">
                                {n.title}
                                {n.personal ? <span className="ml-1.5 text-[10px] uppercase text-brand">para ti</span> : null}
                              </div>
                              {n.meta ? (
                                <div className="mt-0.5 break-words text-xs text-ink-muted">{simplifyNotice(n.meta)}</div>
                              ) : null}
                              <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-faint">
                                {ago(n.createdAt)}
                                {!n.read ? <span className="font-medium text-brand">· nuevo</span> : null}
                              </div>
                            </div>
                            {link ? <ChevronRight className="mt-2 size-4 shrink-0 text-ink-faint" aria-hidden /> : null}
                          </div>
                          {n.actions?.type === "campaign-confirm" ? (
                            <div className="px-4 pb-3 pl-[3.75rem]">
                              <SendConfirmButtons action={n.actions} />
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
