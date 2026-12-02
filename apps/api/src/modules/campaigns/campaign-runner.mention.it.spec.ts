import { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { CampaignRunner } from "./campaign-runner.service";

const url = process.env.IT_DATABASE_URL;

describe.skipIf(!url)("CampaignRunner: @todos visible", () => {
  const prisma = Object.assign(new PrismaClient({ datasourceUrl: url }), { enabled: true });

  /** A runner whose WhatsApp mentions everyone in `members` per group (or fails for `failFor`). */
  const mk = (members: Record<string, string[]>, failFor: string[] = []) => {
    const plain: { to: string; body: string }[] = [];
    const mentioned: { to: string; body: string }[] = [];
    const notices: { title: string; meta?: string }[] = [];
    const providers = {
      sendMessage: vi.fn(async (_w: string, _p: string, m: { to: string; body: string }) => {
        plain.push({ to: m.to, body: m.body });
        return { id: `wamid-${m.to}` };
      }),
      sendMedia: vi.fn(),
      status: vi.fn(async () => ({ state: "connected" })),
      publish: vi.fn(async () => ({ ok: true, id: "p" })),
    };
    const whatsapp = {
      checkGroupLock: vi.fn(async () => null),
      sendMentioningAll: vi.fn(async (_w: string, to: string, text: string) => {
        if (failFor.includes(to)) throw new Error("demasiados miembros");
        const users = members[to] ?? [];
        const body = text.replace(/@todos\b/i, users.map((u) => `@${u}`).join(" "));
        mentioned.push({ to, body });
        return { id: `wamid-m-${to}`, mentioned: users.length };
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
    return { runner, plain, mentioned, notices, whatsapp };
  };

  const seed = async (ws: string, mentionAll: boolean[]) => {
    const groups = await Promise.all(
      mentionAll.map((on, i) =>
        prisma.group.create({
          data: { workspaceSlug: ws, name: `G${i + 1}`, remoteJid: `${ws}-${i + 1}@g.us`, members: 20, mentionAll: on, maxPerDay: 10 },
        }),
      ),
    );
    const c = await prisma.campaign.create({
      data: {
        workspaceSlug: ws,
        name: "IT todos",
        status: "programada",
        message: "Hola @todos, hoy hay promo",
        addFooter: false,
        channels: ["wa"],
        scheduleType: "once",
        scheduleAt: "2026-12-02T10:00:00.000Z",
        targets: { create: groups.map((g) => ({ groupId: g.id })) },
      },
    });
    return { c, groups };
  };

  it("menciona solo en grupos con @todos activado, una vez al día; en el resto quita @todos", async () => {
    process.env.WHATSAPP_GROUP_DELAY_MS = "0";
    process.env.MENTION_ALL_EXTRA_MS = "0";
    const ws = `it-todos-${Date.now()}`;
    const { c, groups } = await seed(ws, [true, false]);
    const j1 = `${ws}-1@g.us`;
    const j2 = `${ws}-2@g.us`;
    const a = mk({ [j1]: ["5841400001", "5841400002"] });
    await a.runner.run(ws, c.id, { runKey: "manual:t1" });

    expect(a.mentioned).toEqual([{ to: j1, body: "Hola @5841400001 @5841400002, hoy hay promo" }]);
    expect(a.plain).toEqual([{ to: j2, body: "Hola, hoy hay promo" }]);
    const g1 = await prisma.group.findUniqueOrThrow({ where: { id: groups[0]!.id } });
    expect(g1.mentionAllAt).not.toBeNull();
    const log = await prisma.sendLog.findFirstOrThrow({ where: { campaignId: c.id, groupId: g1.id } });
    expect(log.ok).toBe(true);
    expect(a.notices.some((n) => n.title.includes("@todos en 1 grupo"))).toBe(true);

    // Same day again: G1 gets the message without the mention.
    await prisma.campaign.update({ where: { id: c.id }, data: { status: "programada", lastRunAt: null } });
    const b = mk({ [j1]: ["5841400001"] });
    await b.runner.run(ws, c.id, { runKey: "slot:t2" });
    expect(b.mentioned).toEqual([]);
    expect(b.plain.map((p) => p.body)).toEqual(["Hola, hoy hay promo", "Hola, hoy hay promo"]);
    expect(b.notices.find((n) => n.title.includes("@todos"))?.meta).toContain("1 vez al día");
  });

  it("si la mención falla, se desactiva en ese grupo y el mensaje sale igual sin @todos", async () => {
    process.env.WHATSAPP_GROUP_DELAY_MS = "0";
    process.env.MENTION_ALL_EXTRA_MS = "0";
    const ws = `it-todos2-${Date.now()}`;
    const { c, groups } = await seed(ws, [true]);
    const j1 = `${ws}-1@g.us`;
    const a = mk({}, [j1]);
    await a.runner.run(ws, c.id, { runKey: "manual:t3" });

    expect(a.mentioned).toEqual([]);
    expect(a.plain).toEqual([{ to: j1, body: "Hola, hoy hay promo" }]);
    const g1 = await prisma.group.findUniqueOrThrow({ where: { id: groups[0]!.id } });
    expect([g1.mentionAll, g1.mentionAllAt]).toEqual([false, null]);
    const n = a.notices.find((x) => x.title.includes("@todos en 0 grupos"));
    expect(n?.meta).toContain("se desactivó");
  });

  it("sin @todos en el mensaje ni en la campaña, no menciona aunque el grupo lo permita", async () => {
    process.env.WHATSAPP_GROUP_DELAY_MS = "0";
    const ws = `it-todos3-${Date.now()}`;
    const { c } = await seed(ws, [true]);
    await prisma.campaign.update({ where: { id: c.id }, data: { message: "Promo de hoy" } });
    const a = mk({ [`${ws}-1@g.us`]: ["5841400001"] });
    await a.runner.run(ws, c.id, { runKey: "manual:t4" });
    expect(a.whatsapp.sendMentioningAll).not.toHaveBeenCalled();
    expect(a.plain.map((p) => p.body)).toEqual(["Promo de hoy"]);

    // With the campaign switch on (no token in the text), the list goes at the end.
    await prisma.campaign.update({ where: { id: c.id }, data: { mentionAll: true, status: "programada", lastRunAt: null } });
    const b = mk({ [`${ws}-1@g.us`]: ["5841400001"] });
    await b.runner.run(ws, c.id, { runKey: "slot:t5" });
    expect(b.whatsapp.sendMentioningAll).toHaveBeenCalledTimes(1);
  });
});
