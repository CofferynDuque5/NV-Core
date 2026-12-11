import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { writeFileAtomic } from "./auth-state";
import { sanitize } from "./session-manager";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Lets any copy of the app use a WhatsApp number whose socket lives in ANOTHER
 * copy.
 *
 * cPanel/Passenger runs several processes of the app and sends each request to
 * whichever is free. Only one of them may hold a number's WhatsApp socket (two
 * would knock each other off). Before this, a request that landed on a process
 * without the socket — sending from the Inbox, a campaign, «Sincronizar»,
 * «Desconectar» — answered «WhatsApp no está conectado» although the number
 * was connected one process away: it looked like WhatsApp kept disconnecting.
 *
 * How it works, through files in the shared session folder:
 *  1. the asking process writes `req-<id>.json` in `.relay/<session>/`;
 *  2. the process that owns the socket picks it up (renaming it, which only one
 *     process can do), runs it, and writes `res-<id>.json`;
 *  3. the asking process reads the answer and deletes it.
 * A request nobody picked up before its deadline is withdrawn, so it never runs
 * late (a message is never sent twice because of a timeout here).
 */

export type RelayHandler = (key: string, op: string, args: unknown[]) => Promise<unknown>;

export interface RelayRequest {
  id: string;
  key: string;
  op: string;
  args: unknown[];
  /** Epoch ms after which the request must not run anymore. */
  deadline: number;
  from: number;
}

/** Raised when the process that owns the number did not take or finish the request. */
export class RelayTimeoutError extends Error {
  constructor(
    message: string,
    /** True when the request may still have run (it was picked up but no answer came). */
    readonly maybeRan: boolean,
  ) {
    super(message);
    this.name = "RelayTimeoutError";
  }
}

const POLL_MS = 300;
/** Answers or work files older than this are leftovers of a killed process. */
const LEFTOVER_MS = 15 * 60_000;

export class SessionRelay {
  private readonly root: string;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private readonly running = new Set<string>();

  constructor(
    baseDir: string,
    private readonly handler: RelayHandler,
    /** Session keys this process can serve right now (it owns their socket). */
    private readonly served: () => string[],
  ) {
    this.root = join(resolve(baseDir), ".relay");
  }

  private dirOf(key: string): string {
    return join(this.root, sanitize(key));
  }

  // ── Asking side ──────────────────────────────────────────────────────────
  async call<T = unknown>(key: string, op: string, args: unknown[], timeoutMs = 60_000): Promise<T> {
    const dir = this.dirOf(key);
    mkdirSync(dir, { recursive: true });
    const id = randomUUID();
    const req: RelayRequest = { id, key, op, args, deadline: Date.now() + timeoutMs, from: process.pid };
    const reqFile = join(dir, `req-${id}.json`);
    const resFile = join(dir, `res-${id}.json`);
    writeFileAtomic(reqFile, encode(req));
    const until = req.deadline;
    // Once picked up, the owner may still be sending: give it extra time to answer.
    const grace = 30_000;
    for (;;) {
      await sleep(POLL_MS);
      if (existsSync(resFile)) {
        const raw = readFileSync(resFile, "utf8");
        rmSync(resFile, { force: true });
        const res = decode(raw) as { ok: boolean; value?: unknown; error?: string };
        if (res.ok) return res.value as T;
        throw new Error(res.error || "Error en el proceso que atiende WhatsApp.");
      }
      const now = Date.now();
      if (now > until) {
        if (existsSync(reqFile)) {
          // Nobody took it: withdraw it so it never runs late.
          rmSync(reqFile, { force: true });
          throw new RelayTimeoutError("El proceso que atiende este WhatsApp no respondió. Inténtalo de nuevo.", false);
        }
        if (now > until + grace) {
          throw new RelayTimeoutError(
            "WhatsApp tardó demasiado en confirmar; revisa en el teléfono si salió antes de reintentar.",
            true,
          );
        }
      }
    }
  }

  // ── Owner side ───────────────────────────────────────────────────────────
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass: run every pending request for the sessions this process owns. */
  async poll(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    let ran = 0;
    try {
      for (const key of this.served()) {
        const dir = this.dirOf(key);
        if (!existsSync(dir)) continue;
        for (const name of safeList(dir)) {
          const file = join(dir, name);
          if (name.startsWith("req-")) {
            const work = join(dir, `work-${process.pid}-${name.slice(4)}`);
            try {
              renameSync(file, work); // only one process wins the rename
            } catch {
              continue;
            }
            ran += 1;
            void this.run(dir, work);
          } else if ((name.startsWith("res-") || name.startsWith("work-")) && isOld(file)) {
            rmSync(file, { force: true });
          }
        }
      }
    } finally {
      this.busy = false;
    }
    return ran;
  }

  private async run(dir: string, work: string): Promise<void> {
    let req: RelayRequest | null = null;
    try {
      req = decode(readFileSync(work, "utf8")) as RelayRequest;
    } catch {
      rmSync(work, { force: true });
      return;
    }
    const resFile = join(dir, `res-${req.id}.json`);
    if (Date.now() > req.deadline || this.running.has(req.id)) {
      rmSync(work, { force: true });
      return;
    }
    this.running.add(req.id);
    try {
      const value = await this.handler(req.key, req.op, req.args);
      writeFileAtomic(resFile, encode({ ok: true, value }));
    } catch (err) {
      writeFileAtomic(resFile, encode({ ok: false, error: (err as Error)?.message ?? String(err) }));
    } finally {
      this.running.delete(req.id);
      rmSync(work, { force: true });
    }
  }
}

/** JSON with Buffers as base64 (a Buffer's own toJSON would be a huge number array). */
export function encode(value: unknown): string {
  return JSON.stringify(toWire(value));
}

export function decode(text: string): unknown {
  return fromWire(JSON.parse(text));
}

function toWire(v: any): any {
  if (Buffer.isBuffer(v)) return { __buf: v.toString("base64") };
  if (v instanceof Date) return { __date: v.toISOString() };
  if (Array.isArray(v)) return v.map(toWire);
  if (v && typeof v === "object") {
    const out: Record<string, any> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = toWire(x);
    return out;
  }
  return v;
}

function fromWire(v: any): any {
  if (Array.isArray(v)) return v.map(fromWire);
  if (v && typeof v === "object") {
    if (typeof v.__buf === "string" && Object.keys(v).length === 1) return Buffer.from(v.__buf, "base64");
    if (typeof v.__date === "string" && Object.keys(v).length === 1) return new Date(v.__date);
    const out: Record<string, any> = {};
    for (const [k, x] of Object.entries(v)) out[k] = fromWire(x);
    return out;
  }
  return v;
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isOld(file: string): boolean {
  try {
    return Date.now() - statSync(file).mtimeMs > LEFTOVER_MS;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
