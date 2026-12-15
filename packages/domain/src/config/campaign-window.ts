/**
 * «Horario recomendado»: each daily/weekly campaign can own a 3-hour slot of
 * the day («franja») to publish in. Slots of the same brand never overlap,
 * so two campaigns don't land in the same groups at the same time.
 *
 * Times are «HH:MM» on the brand's clock, like every campaign time. A slot
 * stays inside one day (it never crosses midnight).
 */
import { hhmmMinutes, inSendWindow, isHHMM } from "./send-hours";
import { minutesToHHMM } from "./group-lock";

/** Length of a recommended slot. */
export const CAMPAIGN_WINDOW_HOURS = 3;
const WINDOW_MIN = CAMPAIGN_WINDOW_HOURS * 60;
/** A campaign without a slot still «uses» this long after each of its times. */
const TIME_BLOCK_MIN = 60;

/**
 * Starts tried in order: evening, lunch and morning first (when people read
 * their groups the most), then the rest of the day.
 */
export const WINDOW_PREFERRED_STARTS = [
  "19:00", "12:00", "08:00", "15:00", "09:00", "16:00", "13:00", "10:00",
  "17:00", "14:00", "11:00", "18:00", "20:00", "07:00", "21:00", "06:00",
] as const;

/** What the slot logic needs of a campaign. */
export interface WindowCampaign {
  id: string;
  name: string;
  status?: string;
  scheduleType?: string | null;
  scheduleTimes?: string[] | null;
  scheduleAt?: string | null;
  scheduleDays?: number[] | null;
  sendWindow?: string | null;
}

export interface DayBlock {
  from: number;
  to: number;
}

export interface WindowClash {
  id: string;
  name: string;
  /** «19:00–22:00». */
  label: string;
  /** True when the other campaign owns a slot (not just a send time). */
  isWindow: boolean;
}

/** A slot start is valid when the 3 hours fit before midnight. */
export function isWindowStart(v: unknown): v is string {
  if (!isHHMM(v)) return false;
  return hhmmMinutes(v)! + WINDOW_MIN <= 1440;
}

/** «19:00–22:00». */
export function windowLabel(start: string): string {
  const s = hhmmMinutes(start) ?? 0;
  return `${minutesToHHMM(s)}–${minutesToHHMM(s + WINDOW_MIN)}`;
}

/** Statuses whose schedule still matters (finished campaigns free their slot). */
function stillPlanned(status?: string): boolean {
  return status !== "completada";
}

function isRecurring(c: WindowCampaign): boolean {
  return c.scheduleType === "daily" || c.scheduleType === "weekly";
}

/** Days of the week (0–6) the campaign sends on. */
export function campaignDays(c: Pick<WindowCampaign, "scheduleType" | "scheduleDays">): number[] {
  if (c.scheduleType === "weekly") return [...new Set((c.scheduleDays ?? []).filter((d) => d >= 0 && d <= 6))];
  return [0, 1, 2, 3, 4, 5, 6];
}

function campaignTimes(c: WindowCampaign): string[] {
  const times = c.scheduleTimes?.length ? c.scheduleTimes : c.scheduleAt ? [c.scheduleAt] : [];
  return times.filter(isHHMM);
}

/** The parts of the day the campaign occupies: its slot, or an hour after each send time. */
export function campaignBlocks(c: WindowCampaign): DayBlock[] {
  if (!stillPlanned(c.status) || !isRecurring(c)) return [];
  if (isWindowStart(c.sendWindow)) {
    const s = hhmmMinutes(c.sendWindow)!;
    return [{ from: s, to: s + WINDOW_MIN }];
  }
  return campaignTimes(c).map((t) => {
    const s = hhmmMinutes(t)!;
    return { from: s, to: Math.min(1440, s + TIME_BLOCK_MIN) };
  });
}

const overlaps = (a: DayBlock, b: DayBlock) => a.from < b.to && b.from < a.to;
const shareDay = (a: number[], b: number[]) => a.some((d) => b.includes(d));

/**
 * Other campaigns of the brand that already publish inside the slot starting
 * at `start` on any of `days`. `onlyWindows` keeps just the ones that own a slot.
 */
export function windowClashes(
  start: string,
  days: number[],
  others: WindowCampaign[],
  opts: { excludeId?: string | null; onlyWindows?: boolean } = {},
): WindowClash[] {
  if (!isWindowStart(start)) return [];
  const s = hhmmMinutes(start)!;
  const mine: DayBlock = { from: s, to: s + WINDOW_MIN };
  const out: WindowClash[] = [];
  for (const o of others) {
    if (o.id === opts.excludeId) continue;
    const isWindow = isWindowStart(o.sendWindow);
    if (opts.onlyWindows && !isWindow) continue;
    if (!shareDay(days, campaignDays(o))) continue;
    const hit = campaignBlocks(o).find((b) => overlaps(mine, b));
    if (!hit) continue;
    out.push({
      id: o.id,
      name: o.name,
      label: isWindow ? windowLabel(o.sendWindow!) : `${minutesToHHMM(hit.from)}`,
      isWindow,
    });
  }
  return out;
}

/** True when the whole slot is inside the brand's sending hours (or it has none). */
export function windowFitsHours(start: string, hours: { from: string; until: string } | null): boolean {
  if (!hours) return true;
  const s = hhmmMinutes(start);
  if (s === null) return false;
  for (let m = s; m < s + WINDOW_MIN; m += 30) if (!inSendWindow(m % 1440, hours)) return false;
  return true;
}

/**
 * The best free slot for a campaign that sends on `days`: the first preferred
 * start that doesn't touch any other campaign of the brand and fits the
 * brand's sending hours. Null when the day is full.
 */
export function recommendWindow(
  others: WindowCampaign[],
  opts: { days?: number[]; excludeId?: string | null; hours?: { from: string; until: string } | null } = {},
): { start: string; end: string; label: string } | null {
  const days = opts.days?.length ? opts.days : [0, 1, 2, 3, 4, 5, 6];
  // First a slot that touches nothing; then one that only shares time with
  // plain send times (never with another campaign's slot).
  for (const onlyWindows of [false, true]) {
    for (const start of WINDOW_PREFERRED_STARTS) {
      if (!windowFitsHours(start, opts.hours ?? null)) continue;
      if (windowClashes(start, days, others, { excludeId: opts.excludeId, onlyWindows }).length) continue;
      const s = hhmmMinutes(start)!;
      return { start, end: minutesToHHMM(s + WINDOW_MIN), label: windowLabel(start) };
    }
  }
  return null;
}

/** Send times spread inside the slot: 1 → start, 2 → start and +1:30, 3 → every hour. */
export function windowTimes(start: string, count: number): string[] {
  const s = hhmmMinutes(start);
  if (s === null) return [];
  const n = Math.min(3, Math.max(1, Math.round(count)));
  const step = n === 1 ? 0 : n === 2 ? 90 : 60;
  return Array.from({ length: n }, (_, i) => minutesToHHMM(s + i * step));
}

/** Times that fall outside the slot (they must all be inside it). */
export function timesOutsideWindow(times: string[], start: string): string[] {
  const s = hhmmMinutes(start);
  if (s === null) return [];
  return times.filter((t) => {
    const m = hhmmMinutes(t);
    return m === null || m < s || m >= s + WINDOW_MIN;
  });
}
