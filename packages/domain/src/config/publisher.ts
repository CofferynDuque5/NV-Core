import type { PublisherItem, PublisherNetwork, PublisherResult, PublisherStatus } from "../entities";

/** «NV Publicador» — shared rules for the panel, the API and the n8n flows. */

export const PUBLISHER_NETWORKS: PublisherNetwork[] = ["facebook", "instagram", "tiktok"];

export const PUBLISHER_NETWORK_LABEL: Record<PublisherNetwork, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
};

export const PUBLISHER_FLOWS = ["facebook-instagram", "tiktok"] as const;
export type PublisherFlow = (typeof PUBLISHER_FLOWS)[number];

export const PUBLISHER_STATUS_LABEL: Record<PublisherStatus, string> = {
  propuesta: "Por revisar",
  aprobada: "Aprobada · publicando",
  descartada: "Descartada",
  vencida: "Sin respuesta a tiempo",
  publicada: "Publicada",
  parcial: "Publicada en parte",
  fallida: "No se pudo publicar",
};

/** Hours a proposal waits for an answer before it counts as «vencida». */
export const PUBLISHER_DEFAULT_WAIT_HOURS = 24;
export const PUBLISHER_MAX_WAIT_HOURS = 72;

/** «Facebook», «IG», «tik tok» … → the network id, or null. */
export function publisherNetwork(value: unknown): PublisherNetwork | null {
  const v = String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  if (v === "facebook" || v === "fb") return "facebook";
  if (v === "instagram" || v === "ig") return "instagram";
  if (v === "tiktok" || v === "tt") return "tiktok";
  return null;
}

/** Unique, known networks in a stable order. */
export function publisherNetworks(values: unknown[]): PublisherNetwork[] {
  const set = new Set(values.map(publisherNetwork).filter((n): n is PublisherNetwork => n !== null));
  return PUBLISHER_NETWORKS.filter((n) => set.has(n));
}

/** Answered states: n8n stops waiting once a proposal is in one of these. */
export function publisherDecided(status: PublisherStatus): boolean {
  return status !== "propuesta";
}

/**
 * Status once n8n reports results. Networks still without a result keep it
 * «aprobada» (publishing) unless some already failed and none worked.
 */
export function publisherStatusFromResults(
  networks: PublisherNetwork[],
  results: Partial<Record<PublisherNetwork, PublisherResult>>,
): PublisherStatus {
  const targets = networks.length ? networks : (Object.keys(results) as PublisherNetwork[]);
  const done = targets.filter((n) => results[n]);
  const ok = done.filter((n) => results[n]!.ok).length;
  if (!done.length) return "aprobada";
  if (done.length < targets.length) return ok ? "parcial" : "aprobada";
  if (ok === targets.length) return "publicada";
  return ok ? "parcial" : "fallida";
}

/** Proposals first (oldest waiting on top), then the history newest first. */
export function splitPublisherItems(items: PublisherItem[]): { pending: PublisherItem[]; history: PublisherItem[] } {
  const pending = items
    .filter((i) => i.status === "propuesta")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const history = items
    .filter((i) => i.status !== "propuesta")
    .sort((a, b) => (b.decidedAt ?? b.updatedAt).localeCompare(a.decidedAt ?? a.updatedAt));
  return { pending, history };
}
