import { describe, expect, it } from "vitest";
import {
  campaignBlocks,
  recommendWindow,
  timesOutsideWindow,
  windowClashes,
  windowLabel,
  windowTimes,
  type WindowCampaign,
} from "@nv/domain";

import { checkSendWindow } from "./send-window";

const daily = (id: string, extra: Partial<WindowCampaign> = {}): WindowCampaign => ({
  id,
  name: `Campaña ${id}`,
  status: "programada",
  scheduleType: "daily",
  scheduleTimes: [],
  scheduleDays: [],
  ...extra,
});

describe("horario recomendado (franja de 3 horas)", () => {
  it("recommends the evening first when the brand has nothing planned", () => {
    expect(recommendWindow([])).toEqual({ start: "19:00", end: "22:00", label: "19:00–22:00" });
  });

  it("never overlaps another campaign's slot", () => {
    const others = [daily("a", { sendWindow: "19:00", scheduleTimes: ["19:00"] })];
    const rec = recommendWindow(others)!;
    expect(rec.start).toBe("12:00");
    expect(windowClashes(rec.start, [0, 1, 2, 3, 4, 5, 6], others)).toEqual([]);
  });

  it("avoids the send times of campaigns without a slot", () => {
    const others = [daily("a", { scheduleTimes: ["20:30"] }), daily("b", { scheduleTimes: ["13:00"] })];
    // 19–22 touches 20:30, 12–15 touches 13:00 → next preferred is 08:00.
    expect(recommendWindow(others)!.start).toBe("08:00");
  });

  it("only clashes on shared days (weekly campaigns)", () => {
    const others = [daily("a", { scheduleType: "weekly", scheduleDays: [1, 3], sendWindow: "19:00" })];
    expect(recommendWindow(others, { days: [2, 4] })!.start).toBe("19:00");
    expect(recommendWindow(others, { days: [1] })!.start).toBe("12:00");
  });

  it("ignores finished and one-time campaigns", () => {
    const others = [
      daily("a", { status: "completada", sendWindow: "19:00" }),
      daily("b", { scheduleType: "once", scheduleAt: "2026-12-20T19:00:00.000Z" }),
    ];
    expect(campaignBlocks(others[0]!)).toEqual([]);
    expect(recommendWindow(others)!.start).toBe("19:00");
  });

  it("keeps inside the brand's sending hours", () => {
    expect(recommendWindow([], { hours: { from: "09:00", until: "14:00" } })!.start).toBe("09:00");
    expect(recommendWindow([], { hours: { from: "09:00", until: "10:00" } })).toBeNull();
  });

  it("returns null when every slot of the day is taken", () => {
    const starts = ["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"];
    expect(recommendWindow(starts.map((s, i) => daily(String(i), { sendWindow: s })))).toBeNull();
  });

  it("spreads 1–3 sends inside the slot", () => {
    expect(windowTimes("19:00", 1)).toEqual(["19:00"]);
    expect(windowTimes("19:00", 2)).toEqual(["19:00", "20:30"]);
    expect(windowTimes("19:00", 3)).toEqual(["19:00", "20:00", "21:00"]);
    expect(timesOutsideWindow(["18:59", "19:00", "21:59", "22:00"], "19:00")).toEqual(["18:59", "22:00"]);
    expect(windowLabel("21:00")).toBe("21:00–00:00");
  });
});

describe("checkSendWindow (API)", () => {
  it("accepts a free slot with its times inside", () => {
    expect(checkSendWindow(daily("x", { sendWindow: "12:00", scheduleTimes: ["12:00", "13:30"] }), [])).toBe("12:00");
  });

  it("clears with null", () => {
    expect(checkSendWindow(daily("x", { sendWindow: null }), [])).toBeNull();
  });

  it("rejects a slot that overlaps another campaign's slot, naming it", () => {
    const others = [daily("a", { name: "Promo Navidad", sendWindow: "18:00" })];
    expect(() => checkSendWindow(daily("x", { sendWindow: "19:00", scheduleTimes: ["19:00"] }), others)).toThrow(
      /choca con la campaña «Promo Navidad» \(18:00–21:00\)/,
    );
  });

  it("does not compare a campaign with itself", () => {
    const self = daily("x", { sendWindow: "19:00", scheduleTimes: ["19:00"] });
    expect(checkSendWindow(self, [self])).toBe("19:00");
  });

  it("rejects times outside the slot, a late start and one-time campaigns", () => {
    expect(() => checkSendWindow(daily("x", { sendWindow: "19:00", scheduleTimes: ["23:00"] }), [])).toThrow(/fuera de la franja/);
    expect(() => checkSendWindow(daily("x", { sendWindow: "22:00", scheduleTimes: ["22:00"] }), [])).toThrow(/21:00/);
    expect(() =>
      checkSendWindow(daily("x", { scheduleType: "once", sendWindow: "19:00", scheduleTimes: [] }), []),
    ).toThrow(/diarias o semanales/);
  });
});
