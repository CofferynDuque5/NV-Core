import { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { NotificationsService } from "../notifications/notifications.module";
import { PublisherService, decisionView, type ProposalDto } from "./publisher.module";

const url = process.env.IT_DATABASE_URL;
describe.skipIf(!url)("NV Publicador contra PostgreSQL real", () => {
  const prisma = Object.assign(new PrismaClient({ datasourceUrl: url }), { enabled: true });
  const audit = { record: async () => undefined };
  const notifications = new NotificationsService(prisma as never);
  const service = new PublisherService(prisma as never, audit as never, notifications);

  const proposal = (over: Partial<ProposalDto> = {}): ProposalDto => ({
    flujo: "facebook-instagram",
    clave: "github:acme/notas",
    nombre: "Notas Libres",
    url: "https://notas.example.com",
    texto: "🛠️ Herramienta gratis: Notas Libres\n🔗 https://notas.example.com",
    informe: "Licencia MIT · la web abre",
    imagen: "https://notas.example.com/og.png",
    redes: ["Facebook", "Instagram"],
    ...over,
  });

  it("la llave identifica la marca y solo se guarda su huella", async () => {
    const ws = `it-pub-k-${Date.now()}`;
    const { key, setup } = await service.newKey(ws, "dueno@nv.tv");
    expect(key).toMatch(/^nvp_/);
    expect(setup.keyHint).toBe(key.slice(-4));
    expect(await service.brandForKey(key)).toBe(ws);
    const row = await prisma.publisherKey.findUnique({ where: { workspaceSlug: ws } });
    expect(row!.hash).not.toContain(key);
    expect(row!.lastUsedAt).not.toBeNull();

    const second = await service.newKey(ws, "dueno@nv.tv");
    expect(await service.brandForKey(key)).toBeNull(); // the old key stops working
    expect(await service.brandForKey(second.key)).toBe(ws);
    await service.removeKey(ws, "dueno@nv.tv");
    expect(await service.brandForKey(second.key)).toBeNull();
    expect((await service.setup(ws)).hasKey).toBe(false);
  });

  it("propuesta → aprobada en el panel → n8n la lee → resultados por red", async () => {
    const ws = `it-pub-a-${Date.now()}`;
    const { item } = await service.propose(ws, proposal());
    expect(item.status).toBe("propuesta");
    expect(item.networks).toEqual(["facebook", "instagram"]);
    expect(await notifications.list(ws, "x@nv.tv")).toEqual(
      expect.arrayContaining([expect.objectContaining({ title: "NV Publicador: nueva propuesta «Notas Libres»" })]),
    );
    expect((await service.decision(ws, item.id)).decidida).toBe(false);

    // n8n retries the same proposal: still one row, still waiting.
    const again = await service.propose(ws, proposal());
    expect(again.item.id).toBe(item.id);
    expect(again.repeated).toBe(false);

    await service.decide(ws, "ana@nv.tv", item.id, "aprobar");
    const d = await service.decision(ws, item.id);
    expect(d).toMatchObject({ estado: "aprobada", decidida: true, data: { approved: true }, decididaPor: "ana@nv.tv" });
    await expect(service.decide(ws, "otro@nv.tv", item.id, "descartar")).rejects.toThrow(/ya fue respondida/);

    let after = await service.result(ws, {
      id: item.id,
      flujo: "facebook-instagram",
      clave: "github:acme/notas",
      red: "Facebook",
      ok: true,
      enlace: "https://www.facebook.com/1/posts/2",
    });
    expect(after.status).toBe("parcial");
    after = await service.result(ws, {
      flujo: "facebook-instagram",
      clave: "github:acme/notas",
      red: "Instagram",
      ok: true,
      enlace: "https://www.instagram.com/p/abc/",
    });
    expect(after.status).toBe("publicada");
    expect(after.results.instagram?.link).toBe("https://www.instagram.com/p/abc/");

    // n8n forgot it and proposes it again: answered «decided, not approved».
    const repeated = await service.propose(ws, proposal());
    expect(repeated.repeated).toBe(true);
    expect((await service.list(ws)).length).toBe(1);
  });

  it("descartar y vencer: n8n deja de esperar", async () => {
    const ws = `it-pub-d-${Date.now()}`;
    const a = (await service.propose(ws, proposal({ clave: "a" }))).item;
    await service.decide(ws, "ana@nv.tv", a.id, "descartar");
    expect(await service.decision(ws, a.id)).toMatchObject({ estado: "descartada", data: { approved: false } });

    const b = (await service.propose(ws, proposal({ clave: "b", esperarHoras: 1 }))).item;
    await prisma.publisherItem.update({ where: { id: b.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const late = await service.decision(ws, b.id);
    expect(late).toMatchObject({ estado: "vencida", decidida: true, data: {} });
    await expect(service.decide(ws, "ana@nv.tv", b.id, "aprobar")).rejects.toThrow(/venció/);

    // A tool that expired can be proposed again another day.
    const again = await service.propose(ws, proposal({ clave: "b" }));
    expect(again.item.id).toBe(b.id);
    expect(again.item.status).toBe("propuesta");
  });

  it("publicado sin preguntar también queda en el historial; fallos avisan", async () => {
    const ws = `it-pub-s-${Date.now()}`;
    const item = await service.result(ws, {
      flujo: "tiktok",
      clave: "hn:123",
      nombre: "Pizarra",
      url: "https://pizarra.example.com",
      red: "tiktok",
      ok: false,
      error: "spam_risk_too_many_posts",
    });
    expect(item.status).toBe("fallida");
    expect(item.decidedBy).toBe("n8n (sin preguntar)");
    expect(item.results.tiktok?.error).toBe("spam_risk_too_many_posts");
    const notes = await notifications.list(ws, "x@nv.tv");
    expect(notes[0]!.title).toBe("NV Publicador: no se publicó «Pizarra» en TikTok");
  });

  it("no deja ver ni decidir propuestas de otra marca", async () => {
    const ws = `it-pub-i-${Date.now()}`;
    const { item } = await service.propose(ws, proposal());
    expect(await service.list(`${ws}-otra`)).toEqual([]);
    await expect(service.decide(`${ws}-otra`, "x", item.id, "aprobar")).rejects.toThrow(/no encontrada/);
    await expect(service.decision(`${ws}-otra`, item.id)).rejects.toThrow(/no encontrada/);
    expect(decisionView(item).decidida).toBe(false);
  });
});
