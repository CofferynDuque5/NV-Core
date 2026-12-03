import { describe, expect, it } from "vitest";
import {
  asLockWindow,
  groupPostingProblems,
  hoursAvoidingLock,
  inLockWindow,
  isPermanentLock,
  isTimedLock,
  learnLockWindow,
  lockWindowLabel,
  minutesUntilLockOpens,
  type LockChange,
} from "@nv/domain";

import { groupStatus, requirementLabels } from "./groups";

const H = 3600_000;
const day0 = Date.UTC(2026, 10, 1);
/** A closure on night `d`: closes at `from` minutes, opens next day at `until` minutes (UTC clock). */
const night = (d: number, from: number, until: number): LockChange[] => [
  { closed: true, at: day0 + d * 24 * H + from * 60_000, minute: from },
  { closed: false, at: day0 + (d + 1) * 24 * H + until * 60_000, minute: until },
];

describe("horario en que el grupo se cierra", () => {
  it("aprende la franja con 3 noches parecidas (cruza la medianoche)", () => {
    const w = learnLockWindow([...night(0, 22 * 60, 7 * 60), ...night(1, 21 * 60 + 50, 7 * 60 + 10), ...night(2, 22 * 60 + 5, 6 * 60 + 55)]);
    expect(w).toEqual({ from: "22:00", until: "07:00", nights: 3, seen: 3 });
    expect(lockWindowLabel(w!)).toBe("Se cierra de 22:00 a 07:00 (visto 3 de 3 veces)");
  });

  it("no inventa una franja con pocas noches o cierres sin patrón", () => {
    expect(learnLockWindow([...night(0, 22 * 60, 7 * 60), ...night(1, 22 * 60, 7 * 60)])).toBeNull();
    expect(
      learnLockWindow([...night(0, 22 * 60, 7 * 60), ...night(1, 14 * 60, 18 * 60), ...night(2, 3 * 60, 9 * 60), ...night(3, 10 * 60, 12 * 60)]),
    ).toBeNull();
  });

  it("ignora cierres repetidos (vistos en una sincronización) y cierres muy cortos", () => {
    const repeated: LockChange[] = [
      ...night(0, 22 * 60, 7 * 60),
      { closed: true, at: day0 + 24 * H + 23 * H, minute: 23 * 60 }, // still closed, seen again
      ...night(1, 22 * 60, 7 * 60).slice(0, 1),
      ...night(1, 22 * 60, 7 * 60).slice(1),
      ...night(2, 22 * 60, 7 * 60),
      // 10 minutes closed: not a closure
      { closed: true, at: day0 + 5 * 24 * H + 12 * H, minute: 12 * 60 },
      { closed: false, at: day0 + 5 * 24 * H + 12 * H + 10 * 60_000, minute: 12 * 60 + 10 },
    ];
    expect(learnLockWindow(repeated)).toMatchObject({ from: "22:00", until: "07:00", nights: 3 });
  });

  it("espera hasta la apertura (+5 min) dentro de la franja; fuera, revisa en 30 min", () => {
    const w = { from: "22:00", until: "07:00", nights: 3, seen: 3 };
    expect(inLockWindow(23 * 60, w)).toBe(true);
    expect(inLockWindow(12 * 60, w)).toBe(false);
    expect(minutesUntilLockOpens(6 * 60, w)).toBe(65);
    expect(minutesUntilLockOpens(23 * 60, w)).toBe(8 * 60 + 5);
    expect(minutesUntilLockOpens(12 * 60, w)).toBe(30);
    expect(minutesUntilLockOpens(12 * 60, null)).toBe(30);
  });

  it("sugiere un horario de envío que evita la franja, dentro del de la marca", () => {
    const w = { from: "22:00", until: "07:00", nights: 3, seen: 3 };
    expect(hoursAvoidingLock(w)).toEqual({ from: "07:00", until: "22:00" });
    expect(hoursAvoidingLock(w, { from: "08:00", until: "23:00" })).toEqual({ from: "08:00", until: "22:00" });
    expect(hoursAvoidingLock(w, { from: "23:00", until: "06:00" })).toBeNull();
  });

  it("lee la franja guardada solo si es válida", () => {
    expect(asLockWindow({ from: "22:00", until: "07:00", nights: 4, seen: 5 })).toEqual({ from: "22:00", until: "07:00", nights: 4, seen: 5 });
    expect(asLockWindow({ from: "25:00", until: "07:00" })).toBeNull();
    expect(asLockWindow("x")).toBeNull();
    expect(asLockWindow(null)).toBeNull();
  });
});

describe("grupo cerrado: esperar, omitir o enviar", () => {
  const now = Date.UTC(2026, 11, 2, 12);
  const recent = new Date(now - 3 * H).toISOString();
  const old = new Date(now - 72 * H).toISOString();
  const w = { from: "22:00", until: "07:00", nights: 3, seen: 3 };

  it("cerrado pero visto abierto hace poco = espera; nunca visto abierto = se omite", () => {
    expect(isTimedLock({ onlyAdmins: true, lastOpenAt: recent }, now)).toBe(true);
    expect(isPermanentLock({ onlyAdmins: true, lastOpenAt: null }, now)).toBe(true);
    expect(isPermanentLock({ onlyAdmins: true, lastOpenAt: old }, now)).toBe(true);
    // With a learned window, up to 7 days closed still counts as «at times» (weekends).
    expect(isTimedLock({ onlyAdmins: true, lastOpenAt: old, lockWindow: w }, now)).toBe(true);
  });

  it("si mi número es admin, el cierre no impide publicar", () => {
    expect(isPermanentLock({ onlyAdmins: true, meAdmin: true, lastOpenAt: null }, now)).toBe(false);
    expect(groupPostingProblems({ name: "G", onlyAdmins: true, meAdmin: true }, { hasImage: true })).toEqual([]);
  });

  it("solo el cierre permanente cuenta como «no apto»", () => {
    expect(groupPostingProblems({ name: "G", onlyAdmins: true }, { hasImage: true })).toEqual(["Solo los administradores pueden escribir."]);
    expect(groupPostingProblems({ name: "G", onlyAdmins: true, lastOpenAt: new Date() }, { hasImage: true })).toEqual([]);
  });

  it("etiquetas y estado en la tabla de grupos", () => {
    const base = { id: "g", name: "G", channel: "wa" as const, members: 10, admins: 1, tags: [] };
    expect(requirementLabels({ ...base, onlyAdmins: true, lastOpenAt: new Date().toISOString(), lockWindow: w })).toEqual([
      "Cerrado ahora",
      "Se cierra 22:00–07:00",
    ]);
    expect(requirementLabels({ ...base, onlyAdmins: true, meAdmin: true })).toEqual(["Eres admin"]);
    expect(requirementLabels({ ...base, onlyAdmins: true })).toEqual(["Solo admins"]);
    expect(groupStatus({ ...base, onlyAdmins: true, lastOpenAt: new Date().toISOString() }).status).toBe("apto");
    expect(groupStatus({ ...base, onlyAdmins: true }).status).toBe("no-apto");
  });
});

describe("ignorar reglas de los grupos", () => {
  it("con ignoreRules solo quedan los apartados y los cerrados para siempre", () => {
    const g = { name: "G", forbidsAds: true, requiresPrice: true, requiresImage: true, category: "ventas" };
    expect(groupPostingProblems(g, { hasImage: false }).length).toBeGreaterThan(0);
    expect(groupPostingProblems(g, { hasImage: false, usesPrice: true, ignoreRules: true })).toEqual([]);
    expect(groupPostingProblems({ ...g, excluded: true }, { hasImage: false, ignoreRules: true })).toEqual([
      "Apartado: nunca se publica aquí.",
    ]);
    expect(groupPostingProblems({ ...g, category: "familia" }, { hasImage: false, ignoreRules: true })[0]).toContain("no se publica publicidad");
    expect(groupPostingProblems({ ...g, onlyAdmins: true }, { hasImage: false, ignoreRules: true })).toEqual([
      "Solo los administradores pueden escribir.",
    ]);
  });
});
