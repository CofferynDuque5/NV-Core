import * as React from "react";
import { toast } from "sonner";
import { simplifyNotice } from "@nv/domain";

import { useNotifications } from "@/hooks/use-domain-data";
import { useUiStore } from "@/stores/ui-store";
import { freshNotices } from "@/lib/notices";

/** Fired so the bell in the top bar rings once. */
export const BELL_EVENT = "nv:bell";

/**
 * New notices pop up wherever you are in the panel (before you only saw a
 * number on the bell). One pop-up per notice, or a single «N avisos nuevos»
 * when several arrive together. Campaign «Confirmar» notices already have
 * their own pop-up (SendConfirmAlerts) and are left to it.
 */
export function NoticeAlerts() {
  const query = useNotifications();
  const openPanel = useUiStore((s) => s.setNotificationsOpen);
  const seen = React.useRef<Set<string> | null>(null);

  React.useEffect(() => {
    const items = query.data;
    if (!items) return;
    const fresh = freshNotices(seen.current, items).filter((n) => n.actions?.type !== "campaign-confirm");
    seen.current = new Set(items.map((n) => n.id));
    if (!fresh.length) return;
    window.dispatchEvent(new Event(BELL_EVENT));
    const view = { label: "Ver", onClick: () => openPanel(true) };
    if (fresh.length > 2) {
      toast(`Tienes ${fresh.length} avisos nuevos`, {
        description: fresh
          .slice(0, 3)
          .map((n) => n.title)
          .join(" · "),
        action: view,
        duration: 6_000,
      });
      return;
    }
    for (const n of fresh) {
      const show =
        n.type === "error" ? toast.error : n.type === "warning" ? toast.warning : n.type === "success" ? toast.success : toast.info;
      show(n.title, {
        id: `notice-${n.id}`,
        description: n.meta ? simplifyNotice(n.meta) : undefined,
        action: view,
        duration: 6_000,
      });
    }
  }, [query.data, openPanel]);

  return null;
}
