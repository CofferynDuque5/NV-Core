import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * WhatsApp credentials on disk that survive the process being killed.
 *
 * Baileys' own `useMultiFileAuthState` writes each file with a plain
 * `writeFile`, which first EMPTIES the file and then writes it. A hosting that
 * kills the app (Passenger recycling an idle process, a restart, the memory
 * limit) in between leaves `creds.json` empty: on the next start Baileys finds
 * no credentials, makes new ones and asks for a fresh QR — the number looks
 * "disconnected" and has to be scanned again.
 *
 * Here every file is written to a temporary name and then renamed over the old
 * one (a rename is atomic: the file is either the old or the new version, never
 * half), and the previous `creds.json` is kept as `creds.json.bak` so a damaged
 * file can still be recovered. Same folder layout and file names as Baileys, so
 * existing sessions keep working.
 */

/** The Baileys helpers this needs (passed in so the ESM-only package isn't imported here). */
export interface AuthBaileys {
  initAuthCreds: () => any;
  BufferJSON: { replacer: (k: string, v: any) => any; reviver: (k: string, v: any) => any };
  proto?: any;
}

export const CREDS_FILE = "creds.json";
export const CREDS_BACKUP = "creds.json.bak";

/** Same file naming as Baileys (keeps existing sessions readable). */
export function fixFileName(file: string): string {
  return file.replace(/\//g, "__").replace(/:/g, "-");
}

/** Write `text` to `path` so readers only ever see the old or the new full content. */
export function writeFileAtomic(path: string, text: string): void {
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  writeFileSync(tmp, text, "utf8");
  try {
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/** Parse a JSON file; null when missing, empty or damaged. */
function readJson(path: string, reviver: (k: string, v: any) => any): any {
  try {
    if (!existsSync(path)) return null;
    const text = readFileSync(path, "utf8");
    if (!text.trim()) return null;
    return JSON.parse(text, reviver);
  } catch {
    return null;
  }
}

/** Credentials as stored: the main file, else the backup (when the main one is empty/damaged). */
export function readStoredCreds(folder: string, baileys: Pick<AuthBaileys, "BufferJSON">): { creds: any; from: "main" | "backup" } | null {
  const main = readJson(join(folder, CREDS_FILE), baileys.BufferJSON.reviver);
  if (main) return { creds: main, from: "main" };
  const backup = readJson(join(folder, CREDS_BACKUP), baileys.BufferJSON.reviver);
  if (backup) return { creds: backup, from: "backup" };
  return null;
}

/**
 * Drop-in replacement for `useMultiFileAuthState(folder)`. `onRecovered` is
 * called when `creds.json` was damaged and the backup was used instead.
 */
export async function useAtomicAuthState(
  folder: string,
  baileys: AuthBaileys,
  onRecovered?: () => void,
): Promise<{ state: { creds: any; keys: any }; saveCreds: () => Promise<void> }> {
  mkdirSync(folder, { recursive: true });
  const { BufferJSON } = baileys;
  const pathOf = (file: string) => join(folder, fixFileName(file));
  const write = (data: any, file: string) => writeFileAtomic(pathOf(file), JSON.stringify(data, BufferJSON.replacer));
  const read = (file: string) => readJson(pathOf(file), BufferJSON.reviver);

  const stored = readStoredCreds(folder, baileys);
  if (stored?.from === "backup") {
    onRecovered?.();
    // Put the good copy back in place right away.
    write(stored.creds, CREDS_FILE);
  }
  const creds = stored?.creds ?? baileys.initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type: string, ids: string[]) => {
          const data: Record<string, any> = {};
          for (const id of ids) {
            let value = read(`${type}-${id}.json`);
            if (type === "app-state-sync-key" && value && baileys.proto?.Message?.AppStateSyncKeyData) {
              value = baileys.proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[id] = value;
          }
          return data;
        },
        set: async (data: Record<string, Record<string, any>>) => {
          for (const category of Object.keys(data)) {
            for (const id of Object.keys(data[category] ?? {})) {
              const value = data[category]![id];
              const file = `${category}-${id}.json`;
              if (value) write(value, file);
              else rmSync(pathOf(file), { force: true });
            }
          }
        },
      },
    },
    saveCreds: async () => {
      const main = pathOf(CREDS_FILE);
      // Keep the last good version before replacing it.
      if (readJson(main, BufferJSON.reviver)) {
        try {
          writeFileAtomic(join(folder, CREDS_BACKUP), readFileSync(main, "utf8"));
        } catch {
          /* best-effort */
        }
      }
      write(creds, CREDS_FILE);
    },
  };
}
