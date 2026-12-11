import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RelayTimeoutError, SessionRelay, decode, encode } from "./session-relay";
import { WhatsappService } from "./whatsapp.service";

let base: string;
const relays: SessionRelay[] = [];
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "nv-relay-"));
});
afterEach(() => {
  for (const r of relays.splice(0)) r.stop();
  rmSync(base, { recursive: true, force: true });
});

function owner(handler: (key: string, op: string, args: unknown[]) => Promise<unknown>, keys = ["w1"]) {
  const r = new SessionRelay(base, handler, () => keys);
  relays.push(r);
  r.start();
  return r;
}

describe("SessionRelay", () => {
  it("round-trips Buffers and dates", () => {
    const v = decode(encode({ b: Buffer.from("hola"), d: new Date("2026-12-11T00:00:00Z"), n: [1, "x"] })) as any;
    expect(v.b.toString()).toBe("hola");
    expect(v.d).toBeInstanceOf(Date);
    expect(v.n).toEqual([1, "x"]);
  });

  it("runs the request in the process that owns the number and returns its answer", async () => {
    const handler = vi.fn(async (_k: string, op: string, args: unknown[]) => ({ op, echo: args[0] }));
    owner(handler);
    const asker = new SessionRelay(base, async () => null, () => []);
    const bytes = Buffer.alloc(200_000, 7);
    await expect(asker.call("w1", "sendChatFile", [{ bytes }], 5_000)).resolves.toMatchObject({ op: "sendChatFile" });
    expect(Buffer.isBuffer((handler.mock.calls[0]![2][0] as any).bytes)).toBe(true);
    expect(readdirSync(join(base, ".relay", "w1"))).toEqual([]); // nothing left behind
  });

  it("passes the owner's error back", async () => {
    owner(async () => {
      throw new Error("WhatsApp rechazó el mensaje");
    });
    const asker = new SessionRelay(base, async () => null, () => []);
    await expect(asker.call("w1", "sendText", [], 5_000)).rejects.toThrow("WhatsApp rechazó el mensaje");
  });

  it("only one owner process runs each request", async () => {
    const a = vi.fn(async () => "a");
    const b = vi.fn(async () => "b");
    owner(a);
    owner(b);
    const asker = new SessionRelay(base, async () => null, () => []);
    await Promise.all(Array.from({ length: 5 }, () => asker.call("w1", "sendText", [], 5_000)));
    expect(a.mock.calls.length + b.mock.calls.length).toBe(5);
  });

  it("a request nobody picks up is withdrawn at its deadline (never runs late)", async () => {
    const asker = new SessionRelay(base, async () => null, () => []);
    const err = (await asker.call("w1", "sendText", [], 700).catch((e: unknown) => e)) as RelayTimeoutError;
    expect(err).toBeInstanceOf(RelayTimeoutError);
    expect(err.maybeRan).toBe(false);
    const handler = vi.fn(async () => "late");
    const late = owner(handler);
    await late.poll();
    expect(handler).not.toHaveBeenCalled();
  });

  it("drops an expired request instead of running it", async () => {
    const dir = join(base, ".relay", "w1");
    const asker = new SessionRelay(base, async () => null, () => []);
    void asker.call("w1", "sendText", [], 1).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 20));
    // Simulate a request that sat there past its deadline.
    for (const f of readdirSync(dir)) writeFileSync(join(dir, f), encode({ id: "x", key: "w1", op: "sendText", args: [], deadline: 1, from: 1 }));
    const handler = vi.fn(async () => "late");
    await owner(handler).poll();
    await new Promise((r) => setTimeout(r, 20));
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("WhatsappService across processes", () => {
  function make() {
    const prisma = {
      enabled: true,
      group: { findFirst: vi.fn(async () => null) },
      conversation: { findFirst: vi.fn(async () => null) },
      whatsappSession: { findUnique: vi.fn(async () => null), upsert: vi.fn(async () => ({})) },
    };
    const config = { get: () => ({ whatsappSessionDir: base }) };
    const svc = new WhatsappService(config as never, prisma as never, {} as never, { emit: vi.fn() } as never, {} as never);
    return svc;
  }
  /** Another live process (our parent) runs the number and reports this status. */
  function otherProcessOwns(key: string, status: string) {
    const dir = join(base, key);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "creds.json"), "{}");
    writeFileSync(join(dir, "owner.json"), JSON.stringify({ pid: process.ppid, at: Date.now(), status }));
  }

  it("a request on a process WITHOUT the socket is sent by the process that has it", async () => {
    otherProcessOwns("w1", "connected");
    const handler = vi.fn(async (_k: string, op: string, args: unknown[]) => ({ id: `${op}:${String(args[0])}` }));
    owner(handler);
    const svc = make();
    expect(svc.isConnected("w1")).toBe(true);
    await expect(svc.sendText("w1", "584120000000", "hola")).resolves.toEqual({ id: "sendText:584120000000" });
    await expect(svc.sendToGroup("w1", "1@g.us", "hola")).resolves.toEqual({ id: "sendToGroup:1@g.us" });
    expect((await svc.status("w1")).status).toBe("connected");
  });

  it("is not connected when the other process says it is reconnecting", async () => {
    otherProcessOwns("w1", "connecting");
    const svc = make();
    expect(svc.isConnected("w1")).toBe(false);
    await expect(svc.sendText("w1", "1", "x")).rejects.toThrow(/no está conectado/);
    expect((await svc.status("w1")).status).toBe("connecting");
  });

  it("«Desconectar» on a process without the socket logs out the one that has it", async () => {
    otherProcessOwns("w1", "connected");
    const handler = vi.fn(async () => null);
    owner(handler);
    await make().disconnect("w1");
    expect(handler).toHaveBeenCalledWith("w1", "logout", []);
  });

  it("the owner refuses operations that are not on the list", async () => {
    const svc = make();
    const live = (svc as unknown as { live: Map<string, unknown> }).live;
    live.set("w1", { isConnected: true, active: true, logout: vi.fn(), sendText: vi.fn(async () => ({ id: "ok" })) });
    await expect(svc.runRelayed("w1", "constructor", [])).rejects.toThrow(/no permitida/);
    await expect(svc.runRelayed("w1", "sendText", ["1", "x"])).resolves.toEqual({ id: "ok" });
    live.set("w1", { isConnected: false, active: true });
    await expect(svc.runRelayed("w1", "sendText", ["1", "x"])).rejects.toThrow(/no está conectado/);
  });

  it("the watchdog leaves alone a number another live process runs", () => {
    otherProcessOwns("w1", "connecting");
    const svc = make();
    svc.sweep();
    expect((svc as unknown as { live: Map<string, unknown> }).live.has("w1")).toBe(false);
  });
});
