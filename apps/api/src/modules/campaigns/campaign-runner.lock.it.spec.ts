import { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { recordGroupLock } from "../whatsapp/group-lock";
import { CampaignRunner } from "./campaign-runner.service";

const url = process.env.IT_DATABASE_URL;

describe.skipIf(!url)("CampaignRunner: grupos que sus administradores cierran a ciertas horas", () => {
  const prisma = Object.assign(new PrismaClient({ datasourceUrl: url }), { enabled: true });

  /**
   * A runner whose «WhatsApp» answers per group from `live` (closed / admin),
   * recording what it saw like the real service does.
   */
  const mk = (ws: string, live: Record<string, { closed: boolean; meAdmin?: boolean }>, failFor: string[] = []) => {
    const sent: string[] = [];
    const notices: { title: string; meta?: string }[] = [];
    const checks: { jid: string; fresh: boolean }[] = [];
    const providers = {
      sendMessage: vi.fn(async (_w: string, _p: string, m: { to: string }) => {
        if (failFor.includes(m.to)) throw new Error("not-acceptable");
        sent.push(m.to);
        return { id: `wamid-${m.to}` };
      }),
      sendMedia: vi.fn(),
      status: vi.fn(async () => ({ state: "connected" })),
      publish: vi.fn(async () => ({ ok: true, id: "p" })),
    };
    const whatsapp = {
      checkGroupLock: vi.fn(async (w: string, jid: string, fresh = false) => {
        checks.push({ jid, fresh });
        const seen = live[jid];
        if (!seen) return null;
        return recordGroupLock(prisma as never, w, jid, seen, fresh ? "send" : "check");
      }),
    };
    const runner = new CampaignRunner(
      {} as never,
      prisma as never,
      providers as never,
      { register: vi.fn(), dispatch: vi.fn() } as never,
      { emit: vi.fn() } as never,
      { record: vi.fn() } as never,
      { create: vi.fn(async (_w: string, n: { title: string; meta?: string }) => void notices.push(n)) } as never,
      undefined,
      whatsapp as never,
    );
    void ws;
    return { runner, sent, notices, checks };
  };

  const seed = async (ws: string) => {
    const groups = await Promise.all(
      [1, 2, 3].map((i) =>
        prisma.group.create({ data: { workspaceSlug: ws, name: `G${i}`, remoteJid: `${ws}-${i}@g.us` } }),
      ),
    );
    const c = await prisma.campaign.create({
      data: {
        workspaceSlug: ws,
        name: "IT cierre",
        status: "programada",
        message: "Hola",
        channels: ["wa"],
        scheduleType: "once",
        scheduleAt: "2026-12-02T10:00:00.000Z",
        targets: { create: groups.map((g) => ({ groupId: g.id })) },
      },
    });
    return { c, groups };
  };

  it("un grupo cerrado ahora espera a que reabra; uno cerrado siempre se omite; si eres admin, sale", async () => {
    process.env.WHATSAPP_GROUP_DELAY_MS = "0";
    const ws = `it-lock-${Date.now()}`;
    const { c, groups } = await seed(ws);
    // G1 was open 2 h ago (closes at times); G3 was never seen open.
    await prisma.group.update({ where: { id: groups[0]!.id }, data: { lastOpenAt: new Date(Date.now() - 2 * 3600_000) } });
    const a = mk(ws, {
      [`${ws}-1@g.us`]: { closed: true, meAdmin: false },
      [`${ws}-2@g.us`]: { closed: true, meAdmin: true },
      [`${ws}-3@g.us`]: { closed: true, meAdmin: false },
    });
    await a.runner.run(ws, c.id, { runKey: "manual:l1" });

    // Only G2 (our number is admin there) got it.
    expect(a.sent).toEqual([`${ws}-2@g.us`]);
    const after = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.pendingGroups).toEqual([groups[0]!.id]);
    const waitMin = (after.pendingAt!.getTime() - Date.now()) / 60_000;
    expect(waitMin).toBeGreaterThan(28);
    expect(waitMin).toBeLessThan(31);
    expect(a.notices.some((n) => n.title.includes("1 grupo está cerrado por sus administradores"))).toBe(true);
    // No failure logged for the waiting or the omitted group.
    const logs = await prisma.sendLog.findMany({ where: { campaignId: c.id } });
    expect(logs.map((l) => [l.groupId, l.ok])).toEqual([[groups[1]!.id, true]]);
    // What WhatsApp said is stored: G1 now closed, with the change logged.
    const g1 = await prisma.group.findUniqueOrThrow({ where: { id: groups[0]!.id } });
    expect([g1.onlyAdmins, g1.meAdmin]).toEqual([true, false]);
    expect(await prisma.groupLockEvent.count({ where: { groupId: groups[0]!.id, closed: true } })).toBe(1);
    const g2 = await prisma.group.findUniqueOrThrow({ where: { id: groups[1]!.id } });
    expect(g2.meAdmin).toBe(true);
  });

  it("si WhatsApp rechaza el envío porque el grupo se acaba de cerrar, espera en vez de fallar", async () => {
    process.env.WHATSAPP_GROUP_DELAY_MS = "0";
    const ws = `it-lock2-${Date.now()}`;
    const { c, groups } = await seed(ws);
    const jid1 = `${ws}-1@g.us`;
    const live: Record<string, { closed: boolean }> = { [jid1]: { closed: false } };
    const a = mk(ws, live, [jid1]);
    // The cached answer said «open»; after the refusal, the fresh one says «closed».
    a.runner["whatsapp" as never] = {
      checkGroupLock: vi.fn(async (w: string, jid: string, fresh = false) =>
        recordGroupLock(prisma as never, w, jid, { closed: fresh && jid === jid1 }, fresh ? "send" : "check"),
      ),
    } as never;
    await a.runner.run(ws, c.id, { runKey: "manual:l2" });

    expect(a.sent.sort()).toEqual([`${ws}-2@g.us`, `${ws}-3@g.us`]);
    const logs = await prisma.sendLog.findMany({ where: { campaignId: c.id } });
    // The refused group leaves no failed row: it waits.
    expect(logs.every((l) => l.ok)).toBe(true);
    expect(logs.some((l) => l.groupId === groups[0]!.id)).toBe(false);
    const after = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.pendingGroups).toEqual([groups[0]!.id]);
    expect(after.status).toBe("completada");
  });

  it("aprende la franja en que el grupo suele cerrarse y espera hasta su hora de apertura", async () => {
    process.env.WHATSAPP_GROUP_DELAY_MS = "0";
    const ws = `it-lock3-${Date.now()}`;
    const { c, groups } = await seed(ws);
    const jid = `${ws}-1@g.us`;
    await prisma.workspaceSettings.create({ data: { workspaceSlug: ws, timeZone: "UTC" } });
    // Three nights: closes at 22:00 UTC and opens at 07:00 UTC.
    // Relative to today: the window is learned from the last 21 days only, so a
    // fixed calendar date made this test start failing as time went by.
    const today = new Date();
    const day0 = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - 6 * 86_400_000;
    for (let d = 0; d < 3; d++) {
      const close = new Date(day0 + d * 86_400_000 + 22 * 3600_000);
      const open = new Date(day0 + (d + 1) * 86_400_000 + 7 * 3600_000);
      await recordGroupLock(prisma as never, ws, jid, { closed: true }, "live", close);
      await recordGroupLock(prisma as never, ws, jid, { closed: false }, "live", open);
    }
    const g = await prisma.group.findUniqueOrThrow({ where: { id: groups[0]!.id } });
    expect(g.lockWindow).toMatchObject({ from: "22:00", until: "07:00", nights: 3, seen: 3 });
    expect(await prisma.groupLockEvent.count({ where: { groupId: g.id } })).toBe(6);

    // Closed now: it waits, and the notice names the usual window.
    await prisma.group.update({ where: { id: g.id }, data: { lastOpenAt: new Date(Date.now() - 3600_000) } });
    const a = mk(ws, { [jid]: { closed: true } });
    await a.runner.run(ws, c.id, { runKey: "manual:l3" });
    expect(a.sent).not.toContain(jid);
    const notice = a.notices.find((n) => n.title.includes("cerrado por sus administradores"));
    expect(notice?.meta).toContain("Se cierra de 22:00 a 07:00");
  });
});
