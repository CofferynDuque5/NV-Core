import type { PublisherItem } from "@nv/domain";

/** Address n8n calls (the API's /api/publicador). */
export function publisherEndpoint(apiUrl: string): string {
  const base = (apiUrl || "").replace(/\/+$/, "");
  return base ? `${base}/api/publicador` : "";
}

/** «Vence en 5 h», «Vence en 40 min», «Vencida». */
export function timeLeftLabel(expiresAt: string | null, now = Date.now()): string | null {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return "Vencida";
  if (ms < 3_600_000) return `Vence en ${Math.max(1, Math.round(ms / 60_000))} min`;
  return `Vence en ${Math.round(ms / 3_600_000)} h`;
}

/** The block to paste into the n8n «Configuración» node. */
export function n8nPanelSnippet(endpoint: string, key: string | null): string {
  return [
    "aprobarEn: 'panel',",
    "panel: {",
    `  url: '${endpoint}',`,
    `  llave: '${key ?? "PEGA_AQUI_TU_LLAVE"}',`,
    "},",
  ].join("\n");
}

/** Where the tool went, e.g. «Facebook e Instagram». */
export function networksLabel(item: Pick<PublisherItem, "networks">): string {
  const names = item.networks.map((n) => (n === "tiktok" ? "TikTok" : n === "instagram" ? "Instagram" : "Facebook"));
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

/** Counts for the tab labels. */
export function publisherCounts(items: PublisherItem[]) {
  return {
    pending: items.filter((i) => i.status === "propuesta").length,
    published: items.filter((i) => i.status === "publicada" || i.status === "parcial").length,
    failed: items.filter((i) => i.status === "fallida").length,
  };
}
