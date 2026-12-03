import { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { CampaignRunner } from "./campaign-runner.service";

const url = process.env.IT_DATABASE_URL;

describe.skipIf(!url)("CampaignRunner: ignorar reglas de los grupos", () => {
  const prisma = Object.assign(new PrismaClient({ datasourceUrl: url }), { enabled: true });

  const mk = () => {
    const sent: string[] = [];
    const providers = {
      sendMessage: vi.fn(async (_w: string, _p: string, m: { to: string }) => {
        sent.push(m.to);
        return { id: `wamid-${m.to}` };
      }),
      sendMedia: vi.fn(),
      status: vi.fn(async () => ({ state: "connected" })),
      publish: vi.fn(async () => ({ ok: true, id: "p" })),
    };
    const runner = new CampaignRunner(
      {} as never,
      prisma as never,
      providers as never,
      { register: vi.fn(), dispatch: vi.fn() } as never,
      { emit: vi.fn() } as never,
      { record: vi.fn() } as never,
      { create: vi.fn(async () => undefined) } as never,
    );
    return { runner, sent };
  };

  it("con las reglas apagadas publica en grupos que prohíben publicidad, piden foto, están fuera de hora o llegaron al límite", async () => {
    process.env.WHATSAPP_GROUP_DELAY_MS = "0";
    const ws = `it-ignore-${Date.now()}`;
    // Its hours open in 2 h: «now» is outside them.
    const now = new Date();
    const hh = (d: Date) => `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    await prisma.workspaceSettings.create({ data: { workspaceSlug: ws, timeZone: "UTC" } });
    const data = [
      { name: "Prohíbe", forbidsAds: true },
      { name: "Foto", requiresImage: true },
      { name: "Fuera de hora", sendFrom: hh(new Date(now.getTime() + 2 * 3600_000)), sendUntil: hh(new Date(now.getTime() + 3 * 3600_000)) },
      { name: "Límite", maxPerDay: 1 },
      { name: "Apartado", excluded: true },
      { name: "Familia", category: "familia" },
    ];
    const groups = await Promise.all(
      data.map((d, i) => prisma.group.create({ data: { workspaceSlug: ws, remoteJid: `${ws}-${i}@g.us`, ...d } })),
    );
    // «Límite» already got one campaign message today.
    const other = await prisma.campaign.create({
      data: { workspaceSlug: ws, name: "Otra", status: "completada", message: "x", channels: ["wa"], scheduleType: "once" },
    });
    await prisma.sendLog.create({
      data: { workspaceSlug: ws, groupId: groups[3]!.id, campaignId: other.id, ok: true, runKey: "otra" },
    });
    const mkCampaign = (ignoreGroupRules: boolean) =>
      prisma.campaign.create({
        data: {
          workspaceSlug: ws,
          name: `IT reglas ${ignoreGroupRules}`,
          // «borrador»: the scheduler (other test files share this DB) never picks it up.
          status: "borrador",
          message: "Promo",
          addFooter: false,
          ignoreGroupRules,
          channels: ["wa"],
          scheduleType: "once",
          scheduleAt: "2026-12-03T10:00:00.000Z",
          targets: { create: groups.map((g) => ({ groupId: g.id })) },
        },
      });

    const a = mk();
    await a.runner.run(ws, (await mkCampaign(false)).id, { runKey: "manual:r1" });
    expect(a.sent).toEqual([]);

    const b = mk();
    await b.runner.run(ws, (await mkCampaign(true)).id, { runKey: "manual:r2" });
    expect(b.sent.sort()).toEqual([0, 1, 2, 3].map((i) => `${ws}-${i}@g.us`).sort());
  });
});
