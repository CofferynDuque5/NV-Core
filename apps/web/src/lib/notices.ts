import type { Notification } from "@nv/domain";

/**
 * Where a notice takes you when you tap it, guessed from its title (notices
 * carry no link). Null when there is no obvious page.
 */
export function noticeLink(n: Pick<Notification, "title">, slug: string): string | null {
  const t = n.title.toLowerCase();
  const to = (m: string) => `/w/${slug}/${m}`;
  if (/^nv publicador/.test(t)) return to("publicador");
  if (/^campaña|campañas?\b/.test(t)) return to("campanas");
  if (/cobro|pago/.test(t)) return to("cobros");
  if (/^whatsapp|^telegram|desconect|conexi/.test(t)) return to("conexiones");
  if (/tarea/.test(t)) return to("tareas");
  if (/informe/.test(t)) return to("informes");
  if (/automatizaci|escalado/.test(t)) return to("automatizaciones");
  if (/publicaci|publicar/.test(t)) return to("calendario");
  if (/baja solicitada|contacto/.test(t)) return to("contactos");
  if (/mensaje|chat|inbox/.test(t)) return to("inbox");
  return null;
}

/**
 * Notices that should pop up now: unread, not seen in an earlier reading and
 * recent (a notice from yesterday found on the first poll doesn't pop up).
 * The first reading (`seen` null) only remembers what is there.
 */
export function freshNotices(
  seen: ReadonlySet<string> | null,
  items: Notification[],
  now = Date.now(),
  maxAgeMs = 15 * 60_000,
): Notification[] {
  if (!seen) return [];
  return items.filter(
    (n) => !n.read && !seen.has(n.id) && now - new Date(n.createdAt).getTime() <= maxAgeMs,
  );
}

export type NoticeGroup = { label: string; items: Notification[] };

/** «Hoy», «Ayer», «Antes» — newest first, empty groups left out. */
export function groupNotices(items: Notification[], now = new Date()): NoticeGroup[] {
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const groups: NoticeGroup[] = [
    { label: "Hoy", items: [] },
    { label: "Ayer", items: [] },
    { label: "Antes", items: [] },
  ];
  for (const n of items) {
    const at = new Date(n.createdAt).getTime();
    groups[at >= startToday ? 0 : at >= startYesterday ? 1 : 2]!.items.push(n);
  }
  return groups.filter((g) => g.items.length > 0);
}
