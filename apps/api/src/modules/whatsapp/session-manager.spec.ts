import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LOCK_TTL_MS, SessionManager } from "./session-manager";

/**
 * Cross-process bits of the session store: the shared QR file and the
 * single-owner lock. These are what let a hosting that runs several copies of
 * the app (Passenger/LiteSpeed) still show the QR and never open the same
 * WhatsApp session twice.
 */
let base: string;
let sm: SessionManager;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "nv-wa-"));
  sm = new SessionManager(base);
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("SessionManager QR file", () => {
  it("round-trips the QR and clears it", () => {
    sm.saveQr("ws", "data:image/png;base64,AAA");
    expect(sm.readQr("ws")).toBe("data:image/png;base64,AAA");
    sm.clearQr("ws");
    expect(sm.readQr("ws")).toBeNull();
  });

  it("is null when nothing was saved", () => {
    expect(sm.readQr("nope")).toBeNull();
  });
});

describe("SessionManager owner lock", () => {
  it("acquires when free and reports itself as owner", () => {
    expect(sm.acquireLock("ws")).toBe(true);
    const o = sm.lockOwner("ws");
    expect(o?.mine).toBe(true);
    expect(o?.fresh).toBe(true);
  });

  it("refuses when another live process holds a fresh lock", () => {
    // Our own parent process is alive and is not us.
    writeFileSync(
      join(sm.dirFor("ws"), "owner.json"),
      JSON.stringify({ pid: process.ppid, at: Date.now() }),
    );
    expect(sm.acquireLock("ws")).toBe(false);
    expect(sm.lockOwner("ws")?.mine).toBe(false);
  });

  it("takes over a stale lock (heartbeat too old) or a dead pid", () => {
    writeFileSync(
      join(sm.dirFor("ws"), "owner.json"),
      JSON.stringify({ pid: process.ppid, at: Date.now() - LOCK_TTL_MS - 1 }),
    );
    expect(sm.acquireLock("ws")).toBe(true);

    writeFileSync(join(sm.dirFor("ws2"), "owner.json"), JSON.stringify({ pid: 999999999, at: Date.now() }));
    expect(sm.acquireLock("ws2")).toBe(true);
  });

  it("only releases its own lock, and deleteSession keeps it", () => {
    sm.acquireLock("ws");
    writeFileSync(join(sm.dirFor("ws"), "creds.json"), "{}");
    sm.deleteSession("ws");
    expect(sm.hasSession("ws")).toBe(false);
    expect(sm.lockOwner("ws")?.mine).toBe(true);
    sm.releaseLock("ws");
    expect(sm.lockOwner("ws")).toBeNull();

    writeFileSync(join(sm.dirFor("other"), "owner.json"), JSON.stringify({ pid: process.ppid, at: Date.now() }));
    sm.releaseLock("other");
    expect(sm.lockOwner("other")).not.toBeNull();
  });
});

describe("SessionManager owner lock across processes", () => {
  it("keeps the live status in the lock and tells a heartbeat it lost the lock", () => {
    expect(sm.acquireLock("ws", "connecting")).toBe(true);
    sm.touchLock("ws", "connected");
    expect(sm.lockOwner("ws")?.status).toBe("connected");
    expect(sm.refreshLock("ws", "connected")).toBe(true);
    // Another live process took it over.
    writeFileSync(join(sm.dirFor("ws"), "owner.json"), JSON.stringify({ pid: process.ppid, at: Date.now() }));
    expect(sm.refreshLock("ws", "connected")).toBe(false);
    expect(sm.lockOwner("ws")?.pid).toBe(process.ppid);
  });

  it("does not take the lock while another process is checking it, but breaks a stale check", () => {
    const guard = join(sm.dirFor("ws"), ".owner.guard");
    mkdirSync(guard);
    expect(sm.acquireLock("ws")).toBe(false);
    // A guard left by a process killed mid-check is ignored after a few seconds.
    const old = new Date(Date.now() - 60_000);
    utimesSync(guard, old, old);
    expect(sm.acquireLock("ws")).toBe(true);
  });

  it("listSessions/hasSession count a session that only has the backup creds", () => {
    writeFileSync(join(sm.dirFor("ws"), "creds.json.bak"), "{}");
    expect(sm.hasSession("ws")).toBe(true);
    expect(sm.listSessions()).toEqual(["ws"]);
  });

  it(
    "only ONE of several processes started at the same instant wins the lock",
    async () => {
      // Real child processes running this very module (Node strips the types).
      const src = mkdtempSync(join(tmpdir(), "nv-wa-src-"));
      try {
        copyFileSync(join(__dirname, "auth-state.ts"), join(src, "auth-state.ts"));
        writeFileSync(
          join(src, "session-manager.ts"),
          readFileSync(join(__dirname, "session-manager.ts"), "utf8").replace('from "./auth-state"', 'from "./auth-state.ts"'),
        );
        writeFileSync(
          join(src, "child.mjs"),
          `const { SessionManager } = await import(${JSON.stringify(join(src, "session-manager.ts"))});
const sm = new SessionManager(process.argv[2]);
const at = Number(process.argv[3]);
while (Date.now() < at) {}
const won = sm.acquireLock("ws");
process.stdout.write(won ? "WIN" : "LOSE");
setTimeout(() => process.exit(0), 1500); // stay alive: a dead owner may be replaced
`,
        );
        for (let round = 0; round < 3; round++) {
          const dir = mkdtempSync(join(tmpdir(), "nv-wa-race-"));
          const at = Date.now() + 1200;
          const outs = await Promise.all(
            Array.from({ length: 6 }, () =>
              new Promise<string>((resolve, reject) => {
                const child = spawn(process.execPath, ["--no-warnings", join(src, "child.mjs"), dir, String(at)]);
                let out = "";
                child.stdout.on("data", (d) => (out += String(d)));
                child.on("error", reject);
                child.on("exit", () => resolve(out));
              }),
            ),
          );
          rmSync(dir, { recursive: true, force: true });
          expect(outs.filter((o) => o === "WIN")).toHaveLength(1);
        }
      } finally {
        rmSync(src, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
