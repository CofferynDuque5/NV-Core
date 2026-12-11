import { describe, expect, it } from "vitest";

import {
  BAD_SESSION_CLEAR_AFTER,
  DISCONNECT,
  REPLACED_DELAY_MS,
  REPLACED_RETRIES,
  MAX_RECONNECT_ATTEMPTS,
  backoffDelay,
  classifyDisconnect,
} from "./reconnect-policy";

describe("classifyDisconnect", () => {
  it("clears credentials on logout / multidevice mismatch", () => {
    for (const code of [DISCONNECT.loggedOut, DISCONNECT.multideviceMismatch]) {
      expect(classifyDisconnect(code).action).toBe("clear");
    }
  });

  it("retries a bad session (500) a few times before dropping the pairing", () => {
    for (let streak = 1; streak < BAD_SESSION_CLEAR_AFTER; streak++) {
      expect(classifyDisconnect(DISCONNECT.badSession, { streak }).action).toBe("retry");
    }
    expect(classifyDisconnect(DISCONNECT.badSession, { streak: BAD_SESSION_CLEAR_AFTER }).action).toBe("clear");
  });

  it("stops when the account is blocked", () => {
    expect(classifyDisconnect(DISCONNECT.forbidden).action).toBe("stop");
  });

  it("connection replaced: retries (after a pause) while we own the session, then stops", () => {
    for (let streak = 1; streak <= REPLACED_RETRIES; streak++) {
      const d = classifyDisconnect(DISCONNECT.connectionReplaced, { streak, ownsLock: true });
      expect(d.action).toBe("retry");
      expect(d.minDelayMs).toBe(REPLACED_DELAY_MS);
    }
    const last = classifyDisconnect(DISCONNECT.connectionReplaced, { streak: REPLACED_RETRIES + 1, ownsLock: true });
    expect(last.action).toBe("stop");
    expect(last.quiet).toBeFalsy();
  });

  it("connection replaced by another process of this server: steps aside quietly", () => {
    const d = classifyDisconnect(DISCONNECT.connectionReplaced, { streak: 1, ownsLock: false });
    expect(d.action).toBe("stop");
    expect(d.quiet).toBe(true);
  });

  it("retries transient closes and unknown codes", () => {
    for (const code of [
      DISCONNECT.connectionClosed,
      DISCONNECT.connectionLost,
      DISCONNECT.unavailableService,
      undefined,
      9999,
    ]) {
      expect(classifyDisconnect(code).action).toBe("retry");
    }
  });

  it("marks restartRequired as an expected retry (no alarm)", () => {
    const d = classifyDisconnect(DISCONNECT.restartRequired);
    expect(d.action).toBe("retry");
    expect(d.expected).toBe(true);
  });

  it("always carries a human-readable reason", () => {
    for (const code of [DISCONNECT.loggedOut, DISCONNECT.forbidden, undefined]) {
      expect(classifyDisconnect(code).reason.length).toBeGreaterThan(0);
    }
  });
});

describe("backoffDelay", () => {
  it("grows exponentially at the low end (rng=0 → base floor)", () => {
    // rng=0 collapses jitter to the base floor, so we see the deterministic min.
    expect(backoffDelay(1, { rng: () => 0 })).toBe(2000);
    expect(backoffDelay(2, { rng: () => 0 })).toBe(2000);
  });

  it("never exceeds the cap even at high attempts (rng=1 → top of range)", () => {
    for (let attempt = 1; attempt <= 20; attempt++) {
      const d = backoffDelay(attempt, { rng: () => 1 });
      expect(d).toBeLessThanOrEqual(60_000);
    }
    // Deep attempts saturate to the cap.
    expect(backoffDelay(20, { rng: () => 1 })).toBe(60_000);
  });

  it("stays within [base, cap] for random jitter", () => {
    for (let attempt = 1; attempt <= 12; attempt++) {
      const d = backoffDelay(attempt, { rng: () => 0.5 });
      expect(d).toBeGreaterThanOrEqual(2000);
      expect(d).toBeLessThanOrEqual(60_000);
    }
  });

  it("honors custom base/cap", () => {
    expect(backoffDelay(1, { baseMs: 500, capMs: 5000, rng: () => 0 })).toBe(500);
    expect(backoffDelay(10, { baseMs: 500, capMs: 5000, rng: () => 1 })).toBe(5000);
  });
});

describe("MAX_RECONNECT_ATTEMPTS", () => {
  it("is a sane positive bound", () => {
    expect(MAX_RECONNECT_ATTEMPTS).toBeGreaterThan(0);
    expect(MAX_RECONNECT_ATTEMPTS).toBeLessThanOrEqual(20);
  });
});
