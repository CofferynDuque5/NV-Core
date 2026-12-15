import { describe, expect, it } from "vitest";
import type { PublisherItem } from "@nv/domain";

import { n8nPanelSnippet, networksLabel, publisherCounts, publisherEndpoint, timeLeftLabel } from "./publisher";

describe("NV Publicador (panel)", () => {
  it("arma la dirección para n8n", () => {
    expect(publisherEndpoint("https://api.nv.com/")).toBe("https://api.nv.com/api/publicador");
    expect(publisherEndpoint("")).toBe("");
  });

  it("dice cuánto falta para que venza", () => {
    const now = Date.parse("2026-12-16T10:00:00Z");
    expect(timeLeftLabel(null, now)).toBeNull();
    expect(timeLeftLabel("2026-12-16T15:00:00Z", now)).toBe("Vence en 5 h");
    expect(timeLeftLabel("2026-12-16T10:40:00Z", now)).toBe("Vence en 40 min");
    expect(timeLeftLabel("2026-12-16T10:00:10Z", now)).toBe("Vence en 1 min");
    expect(timeLeftLabel("2026-12-16T09:00:00Z", now)).toBe("Vencida");
  });

  it("da el bloque para el nodo Configuración", () => {
    const s = n8nPanelSnippet("https://x/api/publicador", "nvp_abc");
    expect(s).toContain("aprobarEn: 'panel'");
    expect(s).toContain("url: 'https://x/api/publicador'");
    expect(s).toContain("llave: 'nvp_abc'");
    expect(n8nPanelSnippet("u", null)).toContain("PEGA_AQUI_TU_LLAVE");
  });

  it("nombra las redes y cuenta estados", () => {
    expect(networksLabel({ networks: ["facebook", "instagram", "tiktok"] })).toBe("Facebook, Instagram y TikTok");
    expect(networksLabel({ networks: ["tiktok"] })).toBe("TikTok");
    expect(networksLabel({ networks: [] })).toBe("");
    const items = ["propuesta", "propuesta", "publicada", "parcial", "fallida", "descartada"].map(
      (status) => ({ status }) as PublisherItem,
    );
    expect(publisherCounts(items)).toEqual({ pending: 2, published: 2, failed: 1 });
  });
});
