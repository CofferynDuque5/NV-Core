import { describe, expect, it } from "vitest";
import {
  MENTION_ALL_MAX_MEMBERS,
  mentionAllApplies,
  mentionAllBlocker,
  messageMentionsAll,
  withMentionList,
  withoutMentionToken,
} from "@nv/domain";

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

describe("@todos visible", () => {
  it("detecta @todos en el mensaje", () => {
    expect(messageMentionsAll("Hola @todos, oferta")).toBe(true);
    expect(messageMentionsAll("Hola @TODOS")).toBe(true);
    expect(messageMentionsAll("Hola @todosylosdemas")).toBe(false);
    expect(messageMentionsAll(null)).toBe(false);
  });

  it("solo grupos de WhatsApp hasta el tamaño máximo", () => {
    expect(mentionAllBlocker({ channel: "wa", members: 40 })).toBeNull();
    expect(mentionAllBlocker({ channel: "tg" })).toContain("solo funciona en grupos de WhatsApp");
    expect(mentionAllBlocker({ channel: "wa", kind: "channel" })).toContain("canales");
    expect(mentionAllBlocker({ channel: "wa", members: MENTION_ALL_MAX_MEMBERS + 1 })).toContain("hasta 256");
  });

  it("se aplica solo si la campaña lo pide, el grupo lo permite y no se usó hoy", () => {
    const g = { channel: "wa", members: 30, mentionAll: true };
    expect(mentionAllApplies(g, false, "2026-12-02", dayOf)).toEqual({ apply: false, reason: null });
    expect(mentionAllApplies(g, true, "2026-12-02", dayOf).apply).toBe(true);
    expect(mentionAllApplies({ ...g, mentionAll: false }, true, "2026-12-02", dayOf).reason).toContain("no tiene @todos");
    const used = { ...g, mentionAllAt: "2026-12-02T08:00:00.000Z" };
    expect(mentionAllApplies(used, true, "2026-12-02", dayOf).reason).toContain("1 vez al día");
    expect(mentionAllApplies(used, true, "2026-12-03", dayOf).apply).toBe(true);
    expect(mentionAllApplies({ ...g, members: 900 }, true, "2026-12-02", dayOf).apply).toBe(false);
  });

  it("quita @todos donde no va y pone la lista visible donde sí", () => {
    expect(withoutMentionToken("Hola @todos, hoy hay promo")).toBe("Hola, hoy hay promo");
    expect(withoutMentionToken("@todos\nPromo")).toBe("Promo");
    expect(withMentionList("Hola @todos hoy hay promo", ["581", "582"])).toBe("Hola @581 @582 hoy hay promo");
    expect(withMentionList("Promo", ["581"])).toBe("Promo\n\n@581");
    expect(withMentionList("Hola @todos", [])).toBe("Hola");
  });
});
