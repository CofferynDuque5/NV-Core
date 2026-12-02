export type WhatsappStatusValue = "disconnected" | "connecting" | "qr" | "connected";

export interface WhatsappStatus {
  status: WhatsappStatusValue;
  provider: "baileys";
  /** 1 = the brand's main number; 2, 3… = extra numbers. */
  line?: number;
  /** Name the user gave the number («Ventas»). */
  label?: string | null;
  number: string | null;
  lastConnectionAt: string | null;
  groupsCount: number;
  contactsCount: number;
  /** Last failure reason, surfaced in the panel (null when healthy). */
  error?: string | null;
  /** QR (data URL) when status is "qr", for HTTP polling (no WebSocket needed). */
  qr?: string | null;
  /** Cross-process facts + last events, for the panel's "Diagnóstico". */
  diagnostics?: WhatsappDiagnostics;
}

export interface WhatsappDiagnostics {
  pid: number;
  node: string;
  sessionDir: string;
  hasCreds: boolean;
  owner: { pid: number; fresh: boolean; mine: boolean } | null;
  events: string[];
}

/** A connection alert worth surfacing to the user (panel + notifications). */
export interface SessionAlert {
  level: "warning" | "error";
  reason: string;
}

/** A WhatsApp group as fetched from Baileys. */
export interface WhatsappGroup {
  remoteJid: string;
  subject: string;
  size: number;
  /** Group description, where groups usually write their rules. */
  description?: string | null;
  /** Only admins can send messages ("announce" setting). */
  onlyAdmins?: boolean;
  /** Creator's WhatsApp id. */
  ownerJid?: string | null;
  /** Our number is an admin of the group (it can write while it is closed). */
  meAdmin?: boolean;
}

/** Media descriptor for a WhatsApp send (delivered by public URL). */
export interface WhatsappAttachment {
  url: string;
  kind?: "image" | "video" | "document" | string;
  mime?: string | null;
  filename?: string | null;
}

/** A chat message as a live session reports it to the Inbox. */
export interface SessionChatMessage {
  contactHandle: string;
  contactName: string;
  text: string;
  /** "in" (default) = the contact wrote; "out" = sent from the phone. */
  direction?: "in" | "out";
  /** When it was sent (default: now). */
  at?: Date;
  /** Platform message id, so each message is stored once. */
  externalId?: string | null;
  /** Part of the history sent after linking: stored, but not treated as new. */
  history?: boolean;
  /** Name the brand saved for the number in its own phone (null = not saved). */
  savedName?: string | null;
  /** The contact's own WhatsApp profile name. */
  profileName?: string | null;
  /** Attachment (photo, audio, video, sticker, document). */
  media?: import("./chat-message").MediaInfo;
  /** Sealed WhatsApp message to download the attachment later. */
  mediaRef?: string;
}

/** Callbacks a BaileysSession uses to report changes back to the service. */
export interface SessionEvents {
  onQr(workspaceSlug: string, dataUrl: string): void;
  onStatus(workspaceSlug: string, status: WhatsappStatusValue): void;
  onMeta(
    workspaceSlug: string,
    meta: { number?: string | null; groupsCount?: number; contactsCount?: number; connectedAt?: Date },
  ): void;
  /** Full group list after a sync, so the service can persist it. */
  onGroups(workspaceSlug: string, groups: WhatsappGroup[]): void;
  /** A direct (1:1) chat message (received, or sent from the phone), for the Inbox. */
  onInbound(workspaceSlug: string, msg: SessionChatMessage): void;
  /** Someone (not us) wrote in a group: only the time is used, for «grupos sin actividad». */
  onGroupActivity?(workspaceSlug: string, groupJid: string, at: Date): void;
  /** A group was opened/closed («solo administradores») or our number was made/removed as admin. */
  onGroupLock?(workspaceSlug: string, groupJid: string, seen: { closed?: boolean; meAdmin?: boolean }): void;
  /** Names from the WhatsApp contact list, to replace bare numbers in the Inbox. */
  onContactNames?(workspaceSlug: string, names: { handle: string; name: string; saved?: boolean }[]): void;
  /** A connection problem worth alerting the user about (disconnect, gave up…). */
  onAlert(workspaceSlug: string, alert: SessionAlert): void;
}

/** Load the ESM-only Baileys package from CommonJS without TS turning it into require(). */
const nativeImport = new Function("m", "return import(m)") as (m: string) => Promise<unknown>;
let cached: Promise<Record<string, unknown>> | null = null;
export function loadBaileys(): Promise<Record<string, unknown>> {
  return (cached ??= nativeImport("@whiskeysockets/baileys") as Promise<Record<string, unknown>>);
}

/** Minimal pino-compatible silent logger Baileys accepts. */
export function silentLogger(): Record<string, unknown> {
  const noop = () => undefined;
  const logger: Record<string, unknown> = {
    level: "silent",
    trace: noop,
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    fatal: noop,
  };
  logger.child = () => logger;
  return logger;
}

/** Normalize a phone/handle to a WhatsApp JID. */
export function toJid(to: string): string {
  if (to.includes("@")) return to;
  const digits = to.replace(/[^0-9]/g, "");
  return `${digits}@s.whatsapp.net`;
}

/** Extract the phone number from a Baileys user id like "5215512345678:12@s.whatsapp.net". */
export function numberFromJid(jid: string | undefined | null): string | null {
  if (!jid) return null;
  const digits = jid.split("@")[0]?.split(":")[0]?.replace(/[^0-9]/g, "");
  return digits ? `+${digits}` : null;
}
