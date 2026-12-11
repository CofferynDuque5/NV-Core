import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import { CREDS_BACKUP, CREDS_FILE, writeFileAtomic } from "./auth-state";

/**
 * File-based WhatsApp session store. Baileys writes credentials + keys under
 * `<baseDir>/<workspaceSlug>/`; this manager owns those paths and their lifecycle.
 *
 * It also keeps two small side files per workspace so that a hosting that runs
 * SEVERAL copies of the app (Passenger/LiteSpeed spawn one process per burst of
 * requests) still behaves like one:
 *  - `qr.txt`   → the last QR (data URL) emitted by whichever process owns the
 *                 socket, so any process can serve it over HTTP.
 *  - `owner.json` → {pid, at} heartbeat of the process that owns the socket, so
 *                 two processes never open the same WhatsApp session at once
 *                 (WhatsApp closes both with "connection replaced").
 */
export class SessionManager {
  private readonly base: string;

  constructor(baseDir: string) {
    this.base = resolve(baseDir);
    mkdirSync(this.base, { recursive: true });
  }

  /** Absolute session directory for a workspace (created on demand). */
  dirFor(workspaceSlug: string): string {
    const dir = join(this.base, sanitize(workspaceSlug));
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** True when a workspace already has stored credentials (i.e. was linked). */
  hasSession(workspaceSlug: string): boolean {
    const dir = join(this.base, sanitize(workspaceSlug));
    return existsSync(join(dir, CREDS_FILE)) || existsSync(join(dir, CREDS_BACKUP));
  }

  /** Workspace slugs that currently have stored credentials. */
  listSessions(): string[] {
    if (!existsSync(this.base)) return [];
    return readdirSync(this.base).filter(
      (name) => !name.startsWith(".") && safeIsDir(join(this.base, name)) && this.hasSession(name),
    );
  }

  /** Remove a workspace's stored credentials (on logout / dead session). Keeps the lock. */
  deleteSession(workspaceSlug: string): void {
    const dir = join(this.base, sanitize(workspaceSlug));
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (name === LOCK_FILE || name === EVENTS_FILE || name === GUARD_DIR) continue;
      rmSync(join(dir, name), { recursive: true, force: true });
    }
  }

  /** Base directory (for diagnostics). */
  get baseDir(): string {
    return this.base;
  }

  // ── Event log (diagnostics, shared across processes) ──────────────────────
  /** Append one line to the workspace's event log (kept to the last ~200 lines). */
  appendEvent(workspaceSlug: string, message: string): void {
    try {
      const file = join(this.dirFor(workspaceSlug), EVENTS_FILE);
      const line = `${new Date().toISOString()} [pid ${process.pid}] ${message}\n`;
      let current = existsSync(file) ? readFileSync(file, "utf8") : "";
      if (current.length > 64_000) {
        current = current.split("\n").slice(-200).join("\n");
      }
      writeFileSync(file, current + line, "utf8");
    } catch {
      /* best-effort */
    }
  }

  /** Last `limit` event lines (newest last). */
  readEvents(workspaceSlug: string, limit = 30): string[] {
    try {
      const file = join(this.base, sanitize(workspaceSlug), EVENTS_FILE);
      if (!existsSync(file)) return [];
      return readFileSync(file, "utf8").split("\n").filter(Boolean).slice(-limit);
    } catch {
      return [];
    }
  }

  // ── QR shared across processes ─────────────────────────────────────────────
  saveQr(workspaceSlug: string, dataUrl: string): void {
    try {
      writeFileAtomic(join(this.dirFor(workspaceSlug), QR_FILE), dataUrl);
    } catch {
      /* best-effort */
    }
  }

  readQr(workspaceSlug: string): string | null {
    try {
      const file = join(this.base, sanitize(workspaceSlug), QR_FILE);
      if (!existsSync(file)) return null;
      // A QR older than a couple of minutes is expired on WhatsApp's side anyway.
      if (Date.now() - statSync(file).mtimeMs > QR_TTL_MS) return null;
      return readFileSync(file, "utf8") || null;
    } catch {
      return null;
    }
  }

  clearQr(workspaceSlug: string): void {
    rmSync(join(this.base, sanitize(workspaceSlug), QR_FILE), { force: true });
  }

  // ── Single-owner lock ──────────────────────────────────────────────────────
  /** Who (pid) currently owns the socket for this workspace, if the lock is fresh and alive. */
  lockOwner(workspaceSlug: string): LockOwner | null {
    try {
      const file = join(this.base, sanitize(workspaceSlug), LOCK_FILE);
      if (!existsSync(file)) return null;
      const raw = JSON.parse(readFileSync(file, "utf8")) as { pid?: number; at?: number; status?: string };
      const pid = Number(raw.pid);
      const at = Number(raw.at);
      if (!pid || !at) return null;
      const fresh = Date.now() - at < LOCK_TTL_MS;
      return {
        pid,
        at,
        fresh: fresh && isAlive(pid),
        mine: pid === process.pid,
        status: typeof raw.status === "string" ? raw.status : null,
      };
    } catch {
      return null;
    }
  }

  /**
   * Try to take the lock for this process. Succeeds when nobody holds it, when
   * the holder is this process, or when the holder died / stopped heartbeating.
   *
   * Check-and-take runs inside a tiny cross-process mutex (a directory: creating
   * one is atomic), so two copies of the app that start at the same instant can
   * never BOTH win — which made WhatsApp close both sockets ("conexión
   * reemplazada") and leave the number disconnected.
   */
  acquireLock(workspaceSlug: string, status?: string): boolean {
    const guard = join(this.dirFor(workspaceSlug), GUARD_DIR);
    if (!takeGuard(guard)) return false;
    try {
      const owner = this.lockOwner(workspaceSlug);
      if (owner && owner.fresh && !owner.mine) return false;
      this.touchLock(workspaceSlug, status);
      return true;
    } finally {
      rmSync(guard, { recursive: true, force: true });
    }
  }

  /** Write the lock (atomically: a reader never sees a half-written file). */
  touchLock(workspaceSlug: string, status?: string): void {
    try {
      writeFileAtomic(
        join(this.dirFor(workspaceSlug), LOCK_FILE),
        JSON.stringify({ pid: process.pid, at: Date.now(), ...(status ? { status } : {}) }),
      );
    } catch {
      /* best-effort */
    }
  }

  /**
   * Heartbeat: keep the lock fresh while the socket lives in this process.
   * Returns false when ANOTHER live process holds the lock now (this one lost
   * it, e.g. it was frozen for a while): the caller must close its socket.
   */
  refreshLock(workspaceSlug: string, status?: string): boolean {
    const owner = this.lockOwner(workspaceSlug);
    if (owner && owner.fresh && !owner.mine) return false;
    this.touchLock(workspaceSlug, status);
    return true;
  }

  /** Release the lock, but only if this process owns it. */
  releaseLock(workspaceSlug: string): void {
    const owner = this.lockOwner(workspaceSlug);
    if (owner && !owner.mine) return;
    rmSync(join(this.base, sanitize(workspaceSlug), LOCK_FILE), { force: true });
  }
}

export interface LockOwner {
  pid: number;
  at: number;
  /** Heartbeat recent AND the process still exists. */
  fresh: boolean;
  mine: boolean;
  /** Connection status the owner last reported ("connected", "qr"…). */
  status: string | null;
}

const QR_FILE = "qr.txt";
const LOCK_FILE = "owner.json";
const EVENTS_FILE = "events.log";
const GUARD_DIR = ".owner.guard";
/** A guard left behind by a process killed mid-check is ignored after this. */
const GUARD_STALE_MS = 10_000;
/** Heartbeat interval is 20 s; a lock older than this is considered abandoned. */
export const LOCK_TTL_MS = 60_000;
const QR_TTL_MS = 3 * 60_000;

/** Take the cross-process mutex (mkdir is atomic); breaks a stale one once. */
function takeGuard(guard: string): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(guard);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") return false;
      try {
        if (Date.now() - statSync(guard).mtimeMs < GUARD_STALE_MS) return false;
        rmSync(guard, { recursive: true, force: true });
      } catch {
        return false;
      }
    }
  }
  return false;
}

/** Keep slugs to a safe, single path segment. */
export function sanitize(slug: string): string {
  return slug.replace(/[^a-z0-9_-]/gi, "").slice(0, 64) || "default";
}

function safeIsDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Whether a pid exists (signal 0 = probe only). EPERM means it exists but isn't ours. */
function isAlive(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
