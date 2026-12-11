import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CREDS_BACKUP, CREDS_FILE, useAtomicAuthState, writeFileAtomic } from "./auth-state";

/** Same contract as Baileys' BufferJSON (Buffers survive the JSON round trip). */
const BufferJSON = {
  replacer: (_k: string, v: any) =>
    v?.type === "Buffer" && Array.isArray(v?.data) ? { type: "Buffer", data: Buffer.from(v.data).toString("base64") } : v,
  reviver: (_k: string, v: any) =>
    v?.type === "Buffer" && typeof v?.data === "string" ? Buffer.from(v.data, "base64") : v,
};
const baileys = { BufferJSON, initAuthCreds: () => ({ fresh: true, noiseKey: Buffer.from("new") }) };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nv-auth-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("useAtomicAuthState", () => {
  it("creates fresh creds when nothing is stored and saves them", async () => {
    const { state, saveCreds } = await useAtomicAuthState(dir, baileys);
    expect(state.creds.fresh).toBe(true);
    await saveCreds();
    const again = await useAtomicAuthState(dir, baileys);
    expect(again.state.creds.fresh).toBe(true);
    expect(Buffer.isBuffer(again.state.creds.noiseKey)).toBe(true);
  });

  it("reads creds written by Baileys' own format (existing sessions keep working)", async () => {
    writeFileSync(join(dir, CREDS_FILE), JSON.stringify({ me: { id: "584120000000:1@s.whatsapp.net" } }));
    const { state } = await useAtomicAuthState(dir, baileys);
    expect(state.creds.me.id).toBe("584120000000:1@s.whatsapp.net");
  });

  it("an EMPTY creds.json (process killed mid-write) falls back to the backup — no new QR", async () => {
    const first = await useAtomicAuthState(dir, baileys);
    first.state.creds.me = { id: "1@s.whatsapp.net" };
    await first.saveCreds(); // creds.json = v1
    first.state.creds.registered = true;
    await first.saveCreds(); // creds.json.bak = v1, creds.json = v2
    expect(existsSync(join(dir, CREDS_BACKUP))).toBe(true);

    writeFileSync(join(dir, CREDS_FILE), ""); // what a kill during the old writeFile left behind
    const onRecovered = vi.fn();
    const { state } = await useAtomicAuthState(dir, baileys, onRecovered);
    expect(onRecovered).toHaveBeenCalledOnce();
    expect(state.creds.fresh).toBe(true);
    expect(state.creds.me.id).toBe("1@s.whatsapp.net");
    // The good copy is put back in place.
    expect(JSON.parse(readFileSync(join(dir, CREDS_FILE), "utf8")).me.id).toBe("1@s.whatsapp.net");
  });

  it("stores, reads and deletes signal keys with Baileys' file names", async () => {
    const { state } = await useAtomicAuthState(dir, baileys);
    await state.keys.set({ session: { "123:4@lid": { k: Buffer.from("abc") } }, "pre-key": { "7": { a: 1 } } });
    expect(existsSync(join(dir, "session-123-4@lid.json"))).toBe(true);
    const got = await state.keys.get("session", ["123:4@lid", "missing"]);
    expect(Buffer.from(got["123:4@lid"].k).toString()).toBe("abc");
    expect(got.missing).toBeNull();
    await state.keys.set({ "pre-key": { "7": null } });
    expect(existsSync(join(dir, "pre-key-7.json"))).toBe(false);
  });

  it("app-state-sync keys are rebuilt with proto when available", async () => {
    const fromObject = vi.fn((v: any) => ({ wrapped: v }));
    const b = { ...baileys, proto: { Message: { AppStateSyncKeyData: { fromObject } } } };
    const { state } = await useAtomicAuthState(dir, b);
    await state.keys.set({ "app-state-sync-key": { AAA: { keyData: 1 } } });
    const got = await state.keys.get("app-state-sync-key", ["AAA"]);
    expect(got.AAA).toEqual({ wrapped: { keyData: 1 } });
  });
});

describe("writeFileAtomic", () => {
  it("replaces the file whole and leaves no temp files", () => {
    const file = join(dir, "x.json");
    writeFileAtomic(file, "one");
    writeFileAtomic(file, "two");
    expect(readFileSync(file, "utf8")).toBe("two");
    expect(readdirSync(dir)).toEqual(["x.json"]);
  });
});
