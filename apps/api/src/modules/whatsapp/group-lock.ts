import { Prisma } from "@prisma/client";
import { learnLockWindow, type LockChange, type LockWindow } from "@nv/domain";

import type { PrismaService } from "../../prisma/prisma.service";
import { wallClock } from "../campaigns/date-range";

/** Where a lock observation came from. */
export type LockSource = "live" | "sync" | "check" | "send";

/** What was seen: closed («solo administradores») and/or whether our number is admin. */
export interface LockObservation {
  closed?: boolean;
  meAdmin?: boolean;
}

/** The lock fields of a group after recording an observation. */
export interface GroupLockState {
  id: string;
  onlyAdmins: boolean;
  meAdmin: boolean;
  lastOpenAt: Date | null;
  lockWindow: LockWindow | null;
}

/** Days of open/close changes used to learn the window (and kept). */
const LEARN_DAYS = 21;
const KEEP_DAYS = 60;

/**
 * Record that a WhatsApp group was seen open or closed. A real change is
 * stored as a GroupLockEvent and the usual closed window is learned again
 * (brand's clock). Seeing it open updates lastOpenAt. Returns the group's
 * lock fields, or null when the group is not in the panel.
 */
export async function recordGroupLock(
  prisma: PrismaService,
  workspaceSlug: string,
  remoteJid: string,
  seen: LockObservation,
  source: LockSource,
  at: Date = new Date(),
): Promise<GroupLockState | null> {
  if (!prisma.enabled) return null;
  const g = await prisma.group.findUnique({
    where: { workspaceSlug_remoteJid: { workspaceSlug, remoteJid } },
    select: { id: true, onlyAdmins: true, meAdmin: true, lastOpenAt: true, lockWindow: true },
  });
  if (!g) return null;
  const data: Prisma.GroupUpdateInput = {};
  if (typeof seen.meAdmin === "boolean" && seen.meAdmin !== g.meAdmin) data.meAdmin = seen.meAdmin;
  const changed = typeof seen.closed === "boolean" && seen.closed !== g.onlyAdmins;
  if (typeof seen.closed === "boolean") {
    if (changed) data.onlyAdmins = seen.closed;
    if (!seen.closed) data.lastOpenAt = at;
  }
  let lockWindow = (g.lockWindow as LockWindow | null) ?? null;
  if (changed) {
    await prisma.groupLockEvent.create({
      data: { workspaceSlug, groupId: g.id, closed: seen.closed!, source, at },
    });
    lockWindow = await learnFor(prisma, workspaceSlug, g.id, at);
    data.lockWindow = lockWindow ? (lockWindow as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
  }
  if (Object.keys(data).length > 0) await prisma.group.update({ where: { id: g.id }, data });
  return {
    id: g.id,
    onlyAdmins: changed ? seen.closed! : g.onlyAdmins,
    meAdmin: typeof seen.meAdmin === "boolean" ? seen.meAdmin : g.meAdmin,
    lastOpenAt: seen.closed === false ? at : g.lastOpenAt,
    lockWindow,
  };
}

/** Learn the usual closed window from the last weeks of changes (and drop very old ones). */
async function learnFor(prisma: PrismaService, workspaceSlug: string, groupId: string, now: Date): Promise<LockWindow | null> {
  await prisma.groupLockEvent
    .deleteMany({ where: { groupId, at: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) } } })
    .catch(() => undefined);
  const [events, settings] = await Promise.all([
    prisma.groupLockEvent.findMany({
      where: { groupId, at: { gte: new Date(now.getTime() - LEARN_DAYS * 86_400_000) } },
      orderBy: { at: "asc" },
      select: { closed: true, at: true },
    }),
    prisma.workspaceSettings.findUnique({ where: { workspaceSlug }, select: { timeZone: true } }).catch(() => null),
  ]);
  const tz = settings?.timeZone || "UTC";
  const changes: LockChange[] = events.map((e) => ({
    closed: e.closed,
    at: e.at.getTime(),
    minute: wallClock(e.at, tz).minutes,
  }));
  return learnLockWindow(changes);
}
