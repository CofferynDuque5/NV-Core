import { describe, expect, it } from "vitest";

import { includesMe, isAdminIn } from "./group-admin";

describe("grupo: ¿mi número es administrador?", () => {
  const me = { id: "584121234567:12@s.whatsapp.net", lid: "99887766@lid" };

  it("reconoce mi número por teléfono o por @lid, solo si es admin", () => {
    expect(isAdminIn([{ id: "584121234567@s.whatsapp.net", admin: "admin" }], me)).toBe(true);
    expect(isAdminIn([{ id: "99887766@lid", admin: "superadmin" }], me)).toBe(true);
    expect(isAdminIn([{ id: "99887766@lid", phoneNumber: "584121234567@s.whatsapp.net", admin: null }], me)).toBe(false);
    expect(isAdminIn([{ id: "5800000@s.whatsapp.net", admin: "admin" }], me)).toBe(false);
    expect(isAdminIn(undefined, me)).toBe(false);
    expect(isAdminIn([{ id: "584121234567@s.whatsapp.net", admin: "admin" }], null)).toBe(false);
  });

  it("detecta si un cambio de participantes me incluye (texto u objeto)", () => {
    expect(includesMe(["584121234567@s.whatsapp.net"], me)).toBe(true);
    expect(includesMe([{ id: "99887766@lid" }], me)).toBe(true);
    expect(includesMe(["5800000@s.whatsapp.net"], me)).toBe(false);
  });
});

describe("@todos: a quién se menciona", () => {
  const me = { id: "584121234567:12@s.whatsapp.net", lid: "99887766@lid" };
  it("todos los miembros menos mi número, sin repetir", async () => {
    const { mentionTargets } = await import("./group-admin");
    const out = mentionTargets(
      [
        { id: "584121234567@s.whatsapp.net" },
        { id: "11112222@lid", phoneNumber: "584121234567@s.whatsapp.net" },
        { id: "5841400001@s.whatsapp.net", admin: "admin" },
        { id: "5841400001:3@s.whatsapp.net" },
        { id: "55554444@lid" },
        { id: null },
      ],
      me,
    );
    expect(out).toEqual([
      { jid: "5841400001@s.whatsapp.net", user: "5841400001" },
      { jid: "55554444@lid", user: "55554444" },
    ]);
    expect(mentionTargets(undefined, me)).toEqual([]);
  });
});
