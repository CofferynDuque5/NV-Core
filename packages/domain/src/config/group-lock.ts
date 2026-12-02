/**
 * Groups whose admins close them («solo los administradores pueden escribir»)
 * at certain hours — typically at night — and open them again later.
 *
 * The panel records every time it sees a group open or close (live from
 * WhatsApp, on each sync and right before a send). From those changes it
 * learns the usual closed window, so campaigns wait for the group to reopen
 * instead of failing, and the group can adopt matching sending hours.
 *
 * Everything here is pure: callers convert times to the brand's wall clock.
 */

import { hhmmMinutes, inSendWindow } from "./send-hours";

/** A group that has been seen open within this time is «closed for now», not «always closed». */
export const LOCK_RECENT_OPEN_MS = 48 * 60 * 60 * 1000;
/** With a learned closed window, a group seen open within this time still counts as «closed for now». */
export const LOCK_WINDOW_OPEN_MS = 7 * 24 * 60 * 60 * 1000;
/** A closed group whose reopening time is unknown is checked again after this many minutes. */
export const LOCK_RECHECK_MIN = 30;
/** Closures needed before the panel calls a window «learned». */
export const LOCK_MIN_NIGHTS = 3;
/** How far a closure may drift from the usual time (minutes) and still count. */
export const LOCK_TOLERANCE_MIN = 45;

/** One observed change: the group closed (only admins) or opened. */
export interface LockChange {
  closed: boolean;
  /** Epoch ms of the change. */
  at: number;
  /** Minutes after midnight on the brand's clock when it happened. */
  minute: number;
}

/** The usual closed window, «HH:MM» on the brand's clock (may cross midnight). */
export interface LockWindow {
  /** When the group usually closes. */
  from: string;
  /** When it usually opens again. */
  until: string;
  /** How many closures matched this window. */
  nights: number;
  /** How many closures were seen in total. */
  seen: number;
}

/** The lock-related fields of a group. */
export interface GroupLockInfo {
  /** Only admins can write right now (WhatsApp «announce»). */
  onlyAdmins?: boolean;
  /** The brand's number is an admin of the group (it can write even when closed). */
  meAdmin?: boolean;
  /** Last time the group was seen open (ISO or Date). */
  lastOpenAt?: string | Date | null;
  /** Learned closed window, when there is one (stored as JSON, so checked with {@link asLockWindow}). */
  lockWindow?: unknown;
}

/** A stored value as a LockWindow, or null when it is not one. */
export function asLockWindow(v: unknown): LockWindow | null {
  const w = v as Partial<LockWindow> | null | undefined;
  if (!w || typeof w !== "object" || typeof w.from !== "string" || typeof w.until !== "string") return null;
  if (hhmmMinutes(w.from) === null || hhmmMinutes(w.until) === null) return null;
  return { from: w.from, until: w.until, nights: Number(w.nights) || 0, seen: Number(w.seen) || 0 };
}

function ms(v: string | Date | null | undefined): number | null {
  if (!v) return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** The brand's number cannot write in the group right now. */
export function lockedForUs(g: GroupLockInfo): boolean {
  return g.onlyAdmins === true && g.meAdmin !== true;
}

/**
 * Closed now but opens at times: it was seen open in the last 48 h (7 days
 * when it has a learned closed window). Campaigns wait for these instead of skipping.
 */
export function isTimedLock(g: GroupLockInfo, now: number = Date.now()): boolean {
  if (!lockedForUs(g)) return false;
  const open = ms(g.lastOpenAt);
  if (open === null) return false;
  // With a learned window a closure can last a weekend; without one, two days.
  return now - open <= (asLockWindow(g.lockWindow) ? LOCK_WINDOW_OPEN_MS : LOCK_RECENT_OPEN_MS);
}

/** Closed for the brand's number and not known to reopen: campaigns skip it. */
export function isPermanentLock(g: GroupLockInfo, now: number = Date.now()): boolean {
  return lockedForUs(g) && !isTimedLock(g, now);
}

const pad = (n: number) => String(n).padStart(2, "0");
/** «HH:MM» for minutes after midnight (wraps). */
export function minutesToHHMM(m: number): string {
  const v = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(v / 60))}:${pad(v % 60)}`;
}

/** Shortest distance between two times of day, in minutes (handles midnight). */
function clockDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 1440;
  return Math.min(d, 1440 - d);
}

/** Circular average of times of day (so 23:50 and 00:10 average to 00:00). */
function circularMean(minutes: number[]): number {
  let x = 0;
  let y = 0;
  for (const m of minutes) {
    const a = (m / 1440) * 2 * Math.PI;
    x += Math.cos(a);
    y += Math.sin(a);
  }
  const a = Math.atan2(y, x);
  return Math.round((((a / (2 * Math.PI)) * 1440) % 1440 + 1440) % 1440);
}

/** Times of day that sit within the tolerance of their circular average. */
function cluster(minutes: number[]): { center: number; members: number[] } {
  const center = circularMean(minutes);
  const members = minutes.filter((m) => clockDistance(m, center) <= LOCK_TOLERANCE_MIN);
  // Re-centre on the matching ones so a stray value doesn't pull the average.
  return { center: members.length ? circularMean(members) : center, members };
}

/**
 * Learn the usual closed window from observed changes (any order). A closure
 * is a «closed» change followed by the next «open» one, lasting 30 min–20 h.
 * The window needs {@link LOCK_MIN_NIGHTS} closures that start and end within
 * {@link LOCK_TOLERANCE_MIN} minutes of the usual times, and at least 60 % of
 * the closures seen. Times are rounded to 5 minutes.
 */
export function learnLockWindow(changes: LockChange[]): LockWindow | null {
  // Keep only real changes: a repeated «closed» (seen again on a sync) is the same closure.
  const sorted = [...changes]
    .sort((a, b) => a.at - b.at)
    .filter((c, i, all) => i === 0 || all[i - 1]!.closed !== c.closed);
  const closures: { from: number; until: number }[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const c = sorted[i]!;
    const next = sorted[i + 1]!;
    if (!c.closed) continue;
    const dur = next.at - c.at;
    if (dur < 30 * 60_000 || dur > 20 * 60 * 60_000) continue;
    closures.push({ from: c.minute, until: next.minute });
  }
  if (closures.length < LOCK_MIN_NIGHTS) return null;
  const starts = cluster(closures.map((c) => c.from));
  const ends = cluster(closures.map((c) => c.until));
  const matching = closures.filter(
    (c) =>
      clockDistance(c.from, starts.center) <= LOCK_TOLERANCE_MIN &&
      clockDistance(c.until, ends.center) <= LOCK_TOLERANCE_MIN,
  );
  if (matching.length < LOCK_MIN_NIGHTS || matching.length < closures.length * 0.6) return null;
  const from = circularMean(matching.map((c) => c.from));
  const until = circularMean(matching.map((c) => c.until));
  const r5 = (m: number) => Math.round(m / 5) * 5;
  return {
    from: minutesToHHMM(r5(from)),
    until: minutesToHHMM(r5(until)),
    nights: matching.length,
    seen: closures.length,
  };
}

/** True when `minute` (brand clock) falls in the learned closed window. */
export function inLockWindow(minute: number, w: LockWindow | null | undefined): boolean {
  if (!w || hhmmMinutes(w.from) === null || hhmmMinutes(w.until) === null) return false;
  return inSendWindow(minute, { from: w.from, until: w.until });
}

/**
 * Minutes to wait before trying a closed group again: until the learned
 * window ends when we are inside it (plus 5 min of margin, since admins open
 * by hand), otherwise {@link LOCK_RECHECK_MIN}.
 */
export function minutesUntilLockOpens(minute: number, w: LockWindow | null | undefined): number {
  if (w && inLockWindow(minute, w)) {
    const end = hhmmMinutes(w.until)!;
    return ((end - minute + 1440) % 1440) + 5;
  }
  return LOCK_RECHECK_MIN;
}

/** «Se cierra de 22:00 a 07:00 (visto 5 de 6 noches)». */
export function lockWindowLabel(w: LockWindow): string {
  return `Se cierra de ${w.from} a ${w.until} (visto ${w.nights} de ${w.seen} ${w.seen === 1 ? "vez" : "veces"})`;
}

/**
 * Sending hours that avoid the closed window, inside the brand's hours when
 * it has them: the longest open stretch of the day. Null when nothing is left.
 */
export function hoursAvoidingLock(
  w: LockWindow,
  brand?: { from: string; until: string } | null,
): { from: string; until: string } | null {
  const open: boolean[] = [];
  for (let m = 0; m < 1440; m += 5) open.push(!inLockWindow(m, w) && inSendWindow(m, brand ?? null));
  if (open.every(Boolean) || !open.some(Boolean)) return null;
  // Longest run of open slots, walking around the clock from a closed slot.
  const n = open.length;
  const start = open.findIndex((o) => !o);
  let best = { at: 0, len: 0 };
  let run = { at: 0, len: 0 };
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n;
    if (open[i]) {
      if (run.len === 0) run = { at: i, len: 0 };
      run.len += 1;
      if (run.len > best.len) best = { ...run };
    } else run = { at: 0, len: 0 };
  }
  return { from: minutesToHHMM(best.at * 5), until: minutesToHHMM((best.at + best.len) * 5) };
}
