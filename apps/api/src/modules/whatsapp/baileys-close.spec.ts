import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BaileysSession } from "./baileys.session";
import { DISCONNECT, REPLACED_DELAY_MS } from "./reconnect-policy";
import { SessionManager } from "./session-manager";

/** What the session does when WhatsApp closes the socket (no real network). */
let base: string;
let sm: SessionManager;
beforeEach(() => {
  vi.useFakeTimers();
  base = mkdtempSync(join(tmpdir(), "nv-close-"));
  sm = new SessionManager(base);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(base, { recursive: true, force: true });
});

function make() {
  const events = { onStatus: vi.fn(), onQr: vi.fn(), onMeta: vi.fn(), onGroups: vi.fn(), onInbound: vi.fn(), onAlert: vi.fn() };
  const s = new BaileysSession("ws", sm, events as never);
  writeFileSync(join(sm.dirFor("ws"), "creds.json"), "{}");
  sm.acquireLock("ws", "connected");
  const close = (code: number) => (s as unknown as { handleClose(c: number): void }).handleClose(code);
  const timer = () => (s as unknown as { reconnectTimer: unknown }).reconnectTimer;
  return { s, events, close, timer };
}

describe("BaileysSession on close", () => {
  it("a passing 500 keeps the pairing and retries", () => {
    const { s, events, close, timer } = make();
    close(DISCONNECT.badSession);
    close(DISCONNECT.badSession);
    expect(existsSync(join(sm.dirFor("ws"), "creds.json"))).toBe(true);
    expect(s.currentStatus).toBe("connecting");
    expect(timer()).not.toBeNull();
    expect(events.onAlert).not.toHaveBeenCalled();
  });

  it("500 three times in a row drops the pairing and alerts", () => {
    const { s, events, close } = make();
    close(DISCONNECT.badSession);
    close(DISCONNECT.badSession);
    close(DISCONNECT.badSession);
    expect(existsSync(join(sm.dirFor("ws"), "creds.json"))).toBe(false);
    expect(s.currentStatus).toBe("disconnected");
    expect(events.onAlert).toHaveBeenCalledOnce();
  });

  it("440 while we own the session waits and retries instead of giving up", () => {
    const { s, close, timer } = make();
    close(DISCONNECT.connectionReplaced);
    expect(s.currentStatus).toBe("connecting");
    expect(timer()).not.toBeNull();
    const start = vi.spyOn(s, "start").mockResolvedValue();
    vi.advanceTimersByTime(REPLACED_DELAY_MS - 1);
    expect(start).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalled();
  });

  it("440 when another process of the server owns it: steps aside without alert", () => {
    const { s, events, close, timer } = make();
    writeFileSync(join(sm.dirFor("ws"), "owner.json"), JSON.stringify({ pid: process.ppid, at: Date.now() }));
    close(DISCONNECT.connectionReplaced);
    expect(s.currentStatus).toBe("disconnected");
    expect(timer()).toBeNull();
    expect(events.onAlert).not.toHaveBeenCalled();
    expect(existsSync(join(sm.dirFor("ws"), "creds.json"))).toBe(true);
  });

  it("release() on shutdown frees the lock without logging out", () => {
    const { s } = make();
    (s as unknown as { sock: unknown }).sock = { ev: { removeAllListeners: vi.fn() }, end: vi.fn(), logout: vi.fn() };
    const sock = (s as unknown as { sock: { end: unknown; logout: unknown } }).sock;
    s.release();
    expect(sock.end).toHaveBeenCalled();
    expect(sock.logout).not.toHaveBeenCalled();
    expect(sm.lockOwner("ws")).toBeNull();
    expect(existsSync(join(sm.dirFor("ws"), "creds.json"))).toBe(true);
  });
});
