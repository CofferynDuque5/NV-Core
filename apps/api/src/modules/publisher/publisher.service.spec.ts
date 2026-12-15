import { describe, expect, it } from "vitest";
import { publisherNetworks, publisherStatusFromResults, splitPublisherItems, type PublisherItem } from "@nv/domain";

import { decisionView, hashPublisherKey, keyFromRequest, mapPublisherItem, newPublisherKey } from "./publisher.module";

const req = (headers: Record<string, string>) => ({ header: (name: string) => headers[name.toLowerCase()] }) as never;
const at = (ok: boolean) => ({ ok, link: null, error: ok ? null : "x", at: "2026-12-16T00:00:00.000Z" });

describe("NV Publicador · llave", () => {
  it("genera llaves distintas con prefijo y guarda solo su huella", () => {
    const a = newPublisherKey();
    const b = newPublisherKey();
    expect(a).toMatch(/^nvp_[A-Za-z0-9_-]{40,}$/);
    expect(a).not.toBe(b);
    expect(hashPublisherKey(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashPublisherKey(` ${a} `)).toBe(hashPublisherKey(a));
  });

  it("lee la llave de Authorization o X-Publicador-Llave y rechaza basura", () => {
    const k = newPublisherKey();
    expect(keyFromRequest(req({ authorization: `Bearer ${k}` }))).toBe(k);
    expect(keyFromRequest(req({ "x-publicador-llave": k }))).toBe(k);
    expect(keyFromRequest(req({ authorization: "Bearer abc" }))).toBeNull();
    expect(keyFromRequest(req({ authorization: "Bearer nvp_corta" }))).toBeNull();
    expect(keyFromRequest(req({}))).toBeNull();
  });
});

describe("NV Publicador · estados", () => {
  it("normaliza redes", () => {
    expect(publisherNetworks(["Instagram", "FB", "tik tok", "x", "facebook"])).toEqual([
      "facebook",
      "instagram",
      "tiktok",
    ]);
  });

  it("calcula el estado con los resultados por red", () => {
    const nets = ["facebook", "instagram"] as const;
    expect(publisherStatusFromResults([...nets], {})).toBe("aprobada");
    expect(publisherStatusFromResults([...nets], { facebook: at(true) })).toBe("parcial");
    expect(publisherStatusFromResults([...nets], { facebook: at(false) })).toBe("aprobada");
    expect(publisherStatusFromResults([...nets], { facebook: at(true), instagram: at(true) })).toBe("publicada");
    expect(publisherStatusFromResults([...nets], { facebook: at(true), instagram: at(false) })).toBe("parcial");
    expect(publisherStatusFromResults([...nets], { facebook: at(false), instagram: at(false) })).toBe("fallida");
    expect(publisherStatusFromResults([], { tiktok: at(true) })).toBe("publicada");
  });

  it("n8n recibe la respuesta con la forma de Telegram (data.approved)", () => {
    const row = {
      id: "p1",
      workspaceSlug: "w",
      flow: "tiktok",
      key: "k",
      name: "N",
      url: "https://n.example.com",
      text: "t",
      report: null,
      imageUrl: null,
      networks: ["tiktok"],
      status: "propuesta",
      results: {},
      decidedBy: null,
      decidedAt: null,
      expiresAt: null,
      createdAt: new Date("2026-12-16T10:00:00Z"),
      updatedAt: new Date("2026-12-16T10:00:00Z"),
    };
    const item = mapPublisherItem(row);
    expect(decisionView(item)).toMatchObject({ decidida: false, data: {} });
    expect(decisionView({ ...item, status: "aprobada" })).toMatchObject({ decidida: true, data: { approved: true } });
    expect(decisionView({ ...item, status: "descartada" })).toMatchObject({ decidida: true, data: { approved: false } });
    expect(decisionView({ ...item, status: "vencida" })).toMatchObject({ decidida: true, data: {} });
  });

  it("separa pendientes (la más vieja arriba) e historial (lo último arriba)", () => {
    const base = { createdAt: "", updatedAt: "", decidedAt: null } as unknown as PublisherItem;
    const items = [
      { ...base, id: "a", status: "propuesta", createdAt: "2026-12-16T09:00:00Z" },
      { ...base, id: "b", status: "propuesta", createdAt: "2026-12-15T09:00:00Z" },
      { ...base, id: "c", status: "publicada", decidedAt: "2026-12-14T09:00:00Z", updatedAt: "2026-12-14T09:00:00Z" },
      { ...base, id: "d", status: "descartada", decidedAt: "2026-12-16T08:00:00Z", updatedAt: "2026-12-16T08:00:00Z" },
    ] as PublisherItem[];
    const { pending, history } = splitPublisherItems(items);
    expect(pending.map((i) => i.id)).toEqual(["b", "a"]);
    expect(history.map((i) => i.id)).toEqual(["d", "c"]);
  });
});
