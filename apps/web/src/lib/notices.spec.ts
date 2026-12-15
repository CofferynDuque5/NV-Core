import { describe, expect, it } from "vitest";
import type { Notification } from "@nv/domain";

import { freshNotices, groupNotices, noticeLink } from "./notices";

const NOW = new Date("2026-12-15T18:00:00Z").getTime();
const n = (id: string, over: Partial<Notification> = {}): Notification => ({
  id,
  type: "info",
  title: "Aviso",
  read: false,
  createdAt: new Date(NOW - 60_000).toISOString(),
  ...over,
});

describe("noticeLink", () => {
  it("points each kind of notice to its page", () => {
    expect(noticeLink({ title: "Campaña «Promo» terminada" }, "m")).toBe("/w/m/campanas");
    expect(noticeLink({ title: "Cobro por verificar: Plan Pro" }, "m")).toBe("/w/m/cobros");
    expect(noticeLink({ title: "WhatsApp (número 2): sesión cerrada" }, "m")).toBe("/w/m/conexiones");
    expect(noticeLink({ title: "Te asignaron una tarea: Post" }, "m")).toBe("/w/m/tareas");
    expect(noticeLink({ title: "Informe semanal listo" }, "m")).toBe("/w/m/informes");
    expect(noticeLink({ title: "Baja solicitada: Ana" }, "m")).toBe("/w/m/contactos");
    expect(noticeLink({ title: "NV Publicador: nueva propuesta «Notas»" }, "m")).toBe("/w/m/publicador");
    expect(noticeLink({ title: "NV Publicador: no se publicó «Notas» en TikTok" }, "m")).toBe("/w/m/publicador");
    expect(noticeLink({ title: "Bienvenido" }, "m")).toBeNull();
  });
});

describe("freshNotices", () => {
  it("pops nothing on the first reading", () => {
    expect(freshNotices(null, [n("a")], NOW)).toEqual([]);
  });

  it("pops only new, unread and recent notices", () => {
    const seen = new Set(["a"]);
    const items = [
      n("a"),
      n("b"),
      n("c", { read: true }),
      n("d", { createdAt: new Date(NOW - 3_600_000).toISOString() }),
    ];
    expect(freshNotices(seen, items, NOW).map((x) => x.id)).toEqual(["b"]);
  });
});

describe("groupNotices", () => {
  it("groups by today, yesterday and before", () => {
    const now = new Date(2026, 11, 15, 18, 0);
    const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).toISOString();
    const groups = groupNotices(
      [n("1", { createdAt: at(15, 9) }), n("2", { createdAt: at(14, 23) }), n("3", { createdAt: at(10, 8) })],
      now,
    );
    expect(groups.map((g) => [g.label, g.items.map((x) => x.id)])).toEqual([
      ["Hoy", ["1"]],
      ["Ayer", ["2"]],
      ["Antes", ["3"]],
    ]);
  });
});
