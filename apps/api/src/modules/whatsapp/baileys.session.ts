import { Logger } from "@nestjs/common";

import { withMentionList } from "@nv/domain";
import { includesMe, isAdminIn, mentionTargets } from "./group-admin";
import type { SessionManager } from "./session-manager";
import {
  loadBaileys,
  numberFromJid,
  silentLogger,
  toJid,
  type SessionEvents,
  type WhatsappAttachment,
  type WhatsappGroup,
  type WhatsappStatusValue,
} from "./whatsapp.types";
import {
  chatJid,
  contactLid,
  contactName,
  contactPnJid,
  historyMessages,
  savedContactName,
  toChatMessage,
  type ChatMessage,
} from "./chat-message";
import { MAX_RECONNECT_ATTEMPTS, backoffDelay, classifyDisconnect } from "./reconnect-policy";
import { useAtomicAuthState } from "./auth-state";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * One Baileys WhatsApp connection for a single workspace.
 *
 * Owns the socket lifecycle: emits the QR (as a data URL) to the panel, saves
 * credentials, auto-reconnects on transient drops, and clears the session on a
 * real logout. Group/contact counts are gathered after connecting.
 */
export class BaileysSession {
  private readonly logger: Logger;
  private sock: any = null;
  private status: WhatsappStatusValue = "disconnected";
  private starting = false;
  private manualStop = false;
  /** Terminal close (another session took over / blocked): don't auto-resume. */
  private giveUp = false;
  /** Consecutive failed reconnects; reset to 0 on a successful open. */
  private reconnectAttempts = 0;
  /** Pending reconnect timer, so we never stack overlapping retries. */
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Last failure reason, surfaced in the panel (null when healthy). */
  lastError: string | null = null;
  private readonly contacts = new Set<string>();
  /** "@lid" chat id → phone-number JID, learnt from messages and the contact list. */
  private readonly lidToPn = new Map<string, string>();
  /** Phone (E.164) → contact name, from the contact list. */
  private readonly names = new Map<string, string>();
  /** Phone (E.164) → name the brand saved for it in its own phone. */
  private readonly savedNames = new Map<string, string>();
  /** Raw messages with an attachment, by message id, so the Inbox can download it (last 500). */
  private readonly mediaMessages = new Map<string, any>();
  private baileysMod: any = null;
  /** The user pressed "Conectar": if the stored creds turn out dead, go straight to a fresh QR. */
  private userInitiated = false;
  /** Keeps the cross-process owner lock fresh while this process runs the socket. */
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  /** Last close code and how many times in a row it happened (reset when the socket opens). */
  private closeStreak: { code: number | undefined; n: number } = { code: undefined, n: 0 };
  /** This start() is resuming STORED credentials (vs. a fresh QR pairing). */
  private resumingStored = false;
  /** Fires if stored credentials neither open nor get rejected in time → fresh QR. */
  private resumeWatchdog: ReturnType<typeof setTimeout> | null = null;
  /** Baileys media-upload cache (upload once, reuse across recipients). */
  private readonly mediaCache = new MemoryCache(20 * 60_000);
  /** Downloaded attachment bytes by URL (one download per campaign run). */
  private readonly mediaBytes = new MemoryCache(10 * 60_000);

  constructor(
    private readonly workspaceSlug: string,
    private readonly sessions: SessionManager,
    private readonly events: SessionEvents,
  ) {
    this.logger = new Logger(`WA:${workspaceSlug}`);
  }

  get currentStatus(): WhatsappStatusValue {
    return this.status;
  }

  /** Log + persist to the shared event log (visible in the panel's diagnostics). */
  private note(message: string, level: "log" | "warn" | "error" = "log"): void {
    this.logger[level](message);
    this.sessions.appendEvent(this.workspaceSlug, message);
  }

  get isConnected(): boolean {
    return this.status === "connected";
  }

  /** This process is (or is becoming) the one running the socket. */
  get active(): boolean {
    return this.starting || this.sock !== null || this.reconnectTimer !== null;
  }

  /**
   * Watchdog hook: relaunch a session that dropped and is safe to resume. Only
   * acts on a fully "disconnected" session with stored credentials (never while
   * showing a QR, connecting, backing off, manually stopped, or after a terminal
   * close). This is what keeps WhatsApp alive on a host that restarts the process
   * or after transient retries were exhausted.
   */
  ensureAlive(): void {
    if (this.status !== "disconnected") return;
    if (this.starting || this.reconnectTimer || this.manualStop || this.giveUp) return;
    void this.start();
  }

  private setStatus(status: WhatsappStatusValue): void {
    this.status = status;
    // Other copies of the app read the live status from the lock file.
    if (this.heartbeat) this.sessions.touchLock(this.workspaceSlug, status);
    this.events.onStatus(this.workspaceSlug, status);
  }

  /**
   * Open the socket. Safe to call repeatedly (no-ops while already starting/connected).
   * `userInitiated` = the operator pressed "Conectar": dead stored credentials
   * then fall through to a fresh QR instead of stopping at "desconectado".
   */
  async start(opts: { userInitiated?: boolean } = {}): Promise<void> {
    if (this.starting || this.isConnected) return;
    // Only one process may run a workspace's socket (hostings like Passenger
    // spawn several copies of the app). If another live process owns it, let it.
    if (!this.sessions.acquireLock(this.workspaceSlug, "connecting")) {
      this.note("Otro proceso ya gestiona esta sesión de WhatsApp; no se duplica.");
      return;
    }
    // A fresh start supersedes any pending backoff retry.
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // Never run two sockets for one account: a socket still trying to resume
    // (e.g. the automatic boot-time resume) is torn down first, otherwise
    // WhatsApp closes BOTH with "connection replaced" and the QR never shows.
    if (this.sock) {
      this.note("Cierro el intento anterior antes de abrir uno nuevo.");
      try {
        this.sock.ev?.removeAllListeners?.("connection.update");
        this.sock.end?.(undefined);
      } catch {
        /* ignore */
      }
      this.sock = null;
    }
    this.starting = true;
    this.manualStop = false;
    this.giveUp = false;
    if (opts.userInitiated) this.userInitiated = true;
    this.resumingStored = this.sessions.hasSession(this.workspaceSlug);
    this.startHeartbeat();
    this.armResumeWatchdog();
    // Show "connecting" right away — before any network lookup — so the panel
    // never sits on "desconectado" while we wait for a slow/blocked host.
    if (this.status === "disconnected") this.setStatus("connecting");
    this.note(
      `Iniciando (${opts.userInitiated ? "pulsó Conectar" : "automático"}; credenciales guardadas: ${this.sessions.hasSession(this.workspaceSlug) ? "sí" : "no"}; node ${process.version}).`,
    );
    try {
      const baileys = await loadBaileys();
      this.baileysMod = baileys;
      this.note("Baileys cargado.");
      const makeWASocket = (baileys.default ?? (baileys as any).makeWASocket) as any;
      const { fetchLatestBaileysVersion, makeCacheableSignalKeyStore } = baileys as any;

      const dir = this.sessions.dirFor(this.workspaceSlug);
      // Credentials written atomically (+ backup): a process killed by the
      // hosting mid-write no longer leaves an empty creds.json → no new QR.
      const { state, saveCreds } = await useAtomicAuthState(dir, baileys as any, () =>
        this.note("creds.json estaba dañado; se recuperó la copia de seguridad (no hace falta escanear).", "warn"),
      );
      const auth =
        typeof makeCacheableSignalKeyStore === "function"
          ? { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, silentLogger()) }
          : state;

      // Fetch the current WhatsApp Web protocol version before opening the
      // socket. Without this Baileys uses the version bundled at build time,
      // which WhatsApp rejects once it drifts — the connection closes instantly
      // in a reconnect loop and the QR is never emitted. Falls back to the
      // bundled version if the lookup fails or hangs (offline / blocked host):
      // the fetch has no timeout of its own, so we cap it here.
      let version: number[] | undefined;
      try {
        const res = (await withTimeout(fetchLatestBaileysVersion?.(), VERSION_LOOKUP_TIMEOUT_MS)) as
          | { version?: number[] }
          | undefined;
        version = res?.version;
        if (version) this.note(`WhatsApp Web v${version.join(".")}`);
      } catch (err) {
        this.note(
          `No se pudo obtener la versión de WhatsApp Web; uso la incluida: ${(err as Error).message}`,
          "warn",
        );
      }

      this.sock = makeWASocket({
        auth,
        version,
        // A slow shared host can take a while to finish the handshake; the
        // default 20 s made it give up (and count a failed reconnect) too soon.
        connectTimeoutMs: 60_000,
        keepAliveIntervalMs: 25_000,
        printQRInTerminal: false,
        logger: silentLogger(),
        markOnlineOnConnect: false,
        // Una campaña manda la MISMA imagen a muchos grupos: con esta caché
        // Baileys la sube a WhatsApp una sola vez y la reutiliza (sin ella,
        // re-subía en cada grupo y a partir del segundo solía fallar → solo texto).
        mediaCache: this.mediaCache,
        mediaUploadTimeoutMs: 120_000,
      });

      this.sock.ev.on("creds.update", saveCreds);
      this.sock.ev.on("contacts.upsert", (rows: any[]) => this.trackContacts(rows));
      this.sock.ev.on("contacts.update", (rows: any[]) => this.trackContacts(rows));
      this.sock.ev.on("messaging-history.set", (h: any) => {
        this.trackContacts(h?.contacts ?? []);
        this.seedInboxFromHistory(h?.messages ?? []);
      });
      this.sock.ev.on("messages.upsert", (u: any) => void this.onIncomingMessages(u));
      this.sock.ev.on("connection.update", (u: any) => this.onConnectionUpdate(u));
      // A group's admins switched «solo administradores» on/off (often on a schedule).
      this.sock.ev.on("groups.update", (rows: any[]) => this.onGroupsUpdate(rows));
      // Our number was made (or stopped being) an admin of a group.
      this.sock.ev.on("group-participants.update", (u: any) => this.onParticipantsUpdate(u));
      this.note("Socket abierto; esperando QR o sesión…");
    } catch (err) {
      this.note(`No se pudo iniciar Baileys: ${(err as Error).message}`, "error");
      this.starting = false;
      if (this.resumingStored && this.userInitiated) {
        // Corrupt/incompatible stored session: don't strand the operator — pair fresh.
        this.dropCredsForFreshQr("Las credenciales guardadas están dañadas");
        return;
      }
      this.lastError = `No se pudo iniciar WhatsApp: ${(err as Error).message}`;
      this.stopHeartbeat();
      this.setStatus("disconnected");
    } finally {
      this.starting = false;
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => {
      if (!this.sessions.refreshLock(this.workspaceSlug, this.status)) this.yieldToOther();
    }, HEARTBEAT_MS);
    this.heartbeat.unref?.();
  }

  /**
   * Another live process holds the lock now (this one was frozen past the lock
   * timeout and the other took over): close our socket WITHOUT logging out, so
   * the two never fight over the number.
   */
  private yieldToOther(): void {
    this.note("Otro proceso tomó esta sesión de WhatsApp; este la suelta sin cerrar la vinculación.", "warn");
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.clearResumeWatchdog();
    this.endSocketQuietly();
    this.status = "disconnected";
  }

  /**
   * The app is shutting down (hosting recycles the process, restart, deploy):
   * close the socket without logging out and free the lock right away, so the
   * next process takes the number over in seconds instead of minutes.
   */
  release(): void {
    if (!this.heartbeat && !this.sock) return;
    this.manualStop = true;
    this.note("El proceso se cierra: suelto WhatsApp (sin cerrar la vinculación) para que otro lo retome.");
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.clearResumeWatchdog();
    this.endSocketQuietly();
    this.sessions.releaseLock(this.workspaceSlug);
    this.status = "disconnected";
  }

  private endSocketQuietly(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    try {
      this.sock?.ev?.removeAllListeners?.("connection.update");
      this.sock?.end?.(undefined);
    } catch {
      /* ignore */
    }
    this.sock = null;
  }

  /** Stop owning the session in this process (terminal states only). */
  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.clearResumeWatchdog();
    this.sessions.releaseLock(this.workspaceSlug);
  }

  /**
   * Resuming stored credentials must either open or be rejected quickly. If the
   * socket just hangs (host blips, stale session) and the operator is waiting
   * for a QR, drop the creds and pair fresh instead of sitting on "conectando".
   */
  private armResumeWatchdog(): void {
    this.clearResumeWatchdog();
    if (!this.resumingStored || !this.userInitiated) return;
    this.resumeWatchdog = setTimeout(() => {
      this.resumeWatchdog = null;
      if (this.isConnected || this.status === "qr" || !this.resumingStored) return;
      this.dropCredsForFreshQr(`Sin respuesta en ${RESUME_TIMEOUT_MS / 1000}s con las credenciales guardadas`);
    }, RESUME_TIMEOUT_MS);
    this.resumeWatchdog.unref?.();
  }

  private clearResumeWatchdog(): void {
    if (this.resumeWatchdog) clearTimeout(this.resumeWatchdog);
    this.resumeWatchdog = null;
  }

  /** Discard stored credentials and restart to pair with a fresh QR. */
  private dropCredsForFreshQr(reason: string): void {
    this.note(`${reason}; se descartan y se genera un QR nuevo.`, "warn");
    try {
      this.sock?.ev?.removeAllListeners?.("connection.update");
      this.sock?.end?.(undefined);
    } catch {
      /* ignore */
    }
    this.sock = null;
    this.sessions.deleteSession(this.workspaceSlug);
    this.resumingStored = false;
    this.reconnectAttempts = 0;
    this.lastError = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.setStatus("connecting");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.start({ userInitiated: true });
    }, 500);
  }

  private async onConnectionUpdate(u: any): Promise<void> {
    const { connection, lastDisconnect, qr } = u;

    if (qr) {
      try {
        const { toDataURL } = await import("qrcode");
        const dataUrl = await toDataURL(qr);
        this.resumingStored = false;
        this.clearResumeWatchdog();
        this.setStatus("qr");
        this.events.onQr(this.workspaceSlug, dataUrl);
        this.note("QR generado (escanéalo desde WhatsApp → Dispositivos vinculados).");
      } catch (err) {
        this.note(`No se pudo generar el QR: ${(err as Error).message}`, "warn");
      }
    }

    if (connection === "open") {
      const number = numberFromJid(this.sock?.user?.id);
      // Healthy again: clear the backoff counter and any surfaced error.
      this.reconnectAttempts = 0;
      this.closeStreak = { code: undefined, n: 0 };
      this.lastError = null;
      this.userInitiated = false;
      this.resumingStored = false;
      this.clearResumeWatchdog();
      this.setStatus("connected");
      this.events.onMeta(this.workspaceSlug, { number, connectedAt: new Date() });
      this.note(`Conectado${number ? ` (${number})` : ""}.`);
      void this.sync();
    } else if (connection === "close") {
      this.handleClose(lastDisconnect?.error?.output?.statusCode);
    }
  }

  /** Decide what to do when the socket closes: clear, stop, or retry w/ backoff. */
  private handleClose(statusCode: number | undefined): void {
    this.sock = null;
    this.note(`Conexión cerrada (código ${statusCode ?? "desconocido"}).`, "warn");

    // A user-initiated stop is never an error and never auto-reconnects.
    if (this.manualStop) {
      this.stopHeartbeat();
      this.setStatus("disconnected");
      return;
    }

    this.closeStreak =
      this.closeStreak.code === statusCode ? { code: statusCode, n: this.closeStreak.n + 1 } : { code: statusCode, n: 1 };
    const owner = this.sessions.lockOwner(this.workspaceSlug);
    const ownsLock = !(owner && owner.fresh && !owner.mine);
    const decision = classifyDisconnect(statusCode, { streak: this.closeStreak.n, ownsLock });

    if (decision.action === "clear") {
      // Credentials are dead — drop them so the next connect shows a fresh QR.
      this.sessions.deleteSession(this.workspaceSlug);
      this.reconnectAttempts = 0;
      this.note(`Sesión cerrada: ${decision.reason}`, "warn");
      if (this.userInitiated) {
        // The operator is waiting in front of the panel: don't stop at
        // "desconectado" and make them click again — open a fresh QR now.
        this.userInitiated = false;
        this.lastError = null;
        this.setStatus("connecting");
        this.note("Credenciales descartadas; generando un QR nuevo.");
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          void this.start();
        }, 500);
        return;
      }
      this.lastError = decision.reason;
      this.stopHeartbeat();
      this.setStatus("disconnected");
      this.events.onAlert(this.workspaceSlug, { level: "warning", reason: decision.reason });
      return;
    }

    if (decision.action === "stop" && decision.quiet) {
      // Another process of this same server runs the number: step aside, no alarm.
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = null;
      this.clearResumeWatchdog();
      this.reconnectAttempts = 0;
      this.status = "disconnected";
      this.note(decision.reason);
      return;
    }

    if (decision.action === "stop") {
      // Retrying would be harmful (another session active / blocked). Wait for a
      // manual reconnect and tell the user why. The watchdog must not resume it.
      this.giveUp = true;
      this.reconnectAttempts = 0;
      this.lastError = decision.reason;
      this.stopHeartbeat();
      this.setStatus("disconnected");
      this.note(`Reconexión detenida: ${decision.reason}`, "error");
      this.events.onAlert(this.workspaceSlug, { level: "error", reason: decision.reason });
      return;
    }

    // The operator pressed "Conectar" and the STORED credentials keep failing
    // without WhatsApp rejecting them outright (timeouts, restart loops…):
    // don't make them wait through ten retries — drop the creds and show a QR.
    if (this.userInitiated && this.resumingStored && this.reconnectAttempts >= 1) {
      this.dropCredsForFreshQr("Las credenciales guardadas no responden");
      return;
    }

    // action === "retry": back off, and give up (with an alert) after too many.
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
      const reason = `No se pudo reconectar tras ${MAX_RECONNECT_ATTEMPTS} intentos. Reconecta manualmente.`;
      this.reconnectAttempts = 0;
      this.lastError = reason;
      this.stopHeartbeat();
      this.setStatus("disconnected");
      this.note(reason, "error");
      this.events.onAlert(this.workspaceSlug, { level: "error", reason });
      return;
    }

    const delay = Math.max(backoffDelay(this.reconnectAttempts), decision.minDelayMs ?? 0);
    this.lastError = decision.expected ? null : decision.reason;
    this.setStatus("connecting");
    this.note(
      `${decision.reason} Reintento ${this.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} en ${Math.round(delay / 1000)}s.`,
      "warn",
    );
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.start();
    }, delay);
  }

  /**
   * Forward DIRECT (1:1) messages to the Inbox: what contacts write and what
   * the operator sends from the phone. Groups (`@g.us`), status and channels
   * are skipped. Chats whose number WhatsApp hides behind a "@lid" are resolved
   * to the phone number (needed to answer and to match CRM contacts).
   */
  private async onIncomingMessages(u: any): Promise<void> {
    if (!Array.isArray(u?.messages)) return;
    // "notify" = new messages; "append" also carries what you send from the phone.
    if (u.type !== "notify" && u.type !== "append") return;
    for (const m of u.messages) {
      try {
        if (u.type === "append" && !m?.key?.fromMe) continue;
        const rj: string = m?.key?.remoteJid ?? "";
        if (rj.endsWith("@g.us")) {
          if (u.type === "notify" && !m?.key?.fromMe) {
            const ts = Number(m?.messageTimestamp ?? 0);
            this.events.onGroupActivity?.(this.workspaceSlug, rj, ts > 0 ? new Date(ts * 1000) : new Date());
          }
          continue;
        }
        await this.resolveLid(m?.key);
        const msg = toChatMessage(m, this.lidToPn);
        if (!msg) continue;
        this.events.onInbound(this.workspaceSlug, this.forInbox(msg, m));
      } catch (err) {
        this.logger.warn(`Mensaje ignorado: ${(err as Error).message}`);
      }
    }
  }

  /** Learn the phone number behind a "@lid" chat id, when Baileys knows it. */
  private async resolveLid(key: any): Promise<void> {
    const jid: string = key?.remoteJid ?? "";
    if (!jid.endsWith("@lid") || this.lidToPn.has(jid)) return;
    const alt = chatJid(key);
    if (alt && alt.endsWith("@s.whatsapp.net")) {
      this.lidToPn.set(jid, alt);
      return;
    }
    try {
      const pn = await this.sock?.signalRepository?.lidMapping?.getPNForLID?.(jid);
      if (typeof pn === "string" && pn.includes("@")) this.lidToPn.set(jid, pn.replace(/:\d+@/, "@"));
    } catch {
      /* unknown LID: the message is skipped until WhatsApp tells us the number */
    }
  }

  /**
   * Seed the Inbox with the recent history Baileys sends right after linking:
   * the last messages of each 1:1 chat, in both directions and with their real
   * dates. WhatsApp Web doesn't replay the full history. Stored once per
   * message id, and never treated as new (no automations or AI replies).
   */
  private seedInboxFromHistory(messages: any[]): void {
    const raw = new Map<string, any>();
    for (const m of Array.isArray(messages) ? messages : []) if (typeof m?.key?.id === "string") raw.set(m.key.id, m);
    for (const msg of historyMessages(messages, this.lidToPn)) {
      this.events.onInbound(this.workspaceSlug, {
        ...this.forInbox(msg, msg.externalId ? raw.get(msg.externalId) : null),
        history: true,
      });
    }
  }

  /**
   * A parsed chat message → what the Inbox stores. The chat is named as the
   * brand saved the number in its own phone; else the contact's own WhatsApp
   * name. An attachment carries a sealed copy of the WhatsApp message so the
   * Inbox can download it later, even after a restart.
   */
  private forInbox(msg: ChatMessage, raw: any): import("./whatsapp.types").SessionChatMessage {
    const saved = this.savedNames.get(msg.handle) ?? null;
    const out: import("./whatsapp.types").SessionChatMessage = {
      contactHandle: msg.handle,
      contactName: saved ?? msg.name ?? this.names.get(msg.handle) ?? msg.handle,
      savedName: saved,
      profileName: msg.name,
      text: msg.text,
      direction: msg.direction,
      at: msg.at,
      externalId: msg.externalId,
    };
    if (msg.media) {
      out.media = msg.media;
      const ref = this.sealMediaMessage(raw);
      if (ref) out.mediaRef = ref;
      if (raw && msg.externalId) {
        this.mediaMessages.set(msg.externalId, raw);
        if (this.mediaMessages.size > 500) this.mediaMessages.delete(this.mediaMessages.keys().next().value!);
      }
    }
    return out;
  }

  /** The WhatsApp message (protobuf bytes, base64) needed to download its attachment later. */
  private sealMediaMessage(raw: any): string | null {
    try {
      const proto = this.baileysMod?.proto;
      if (!raw || !proto?.WebMessageInfo) return null;
      return Buffer.from(proto.WebMessageInfo.encode(proto.WebMessageInfo.fromObject(raw)).finish()).toString("base64");
    } catch {
      return null;
    }
  }

  /**
   * Download the attachment of a chat message (photo, audio, video…). `ref` is
   * what {@link forInbox} sealed. When WhatsApp no longer has the file at its
   * old address, the phone is asked to upload it again.
   */
  async downloadChatMedia(ref: string, externalId?: string | null): Promise<Buffer> {
    if (!this.isConnected || !this.sock) throw new Error("WhatsApp no está conectado.");
    const proto = this.baileysMod?.proto;
    const download = this.baileysMod?.downloadMediaMessage;
    if (!proto || typeof download !== "function") throw new Error("WhatsApp no está listo.");
    const raw =
      (externalId ? this.mediaMessages.get(externalId) : null) ?? proto.WebMessageInfo.decode(Buffer.from(ref, "base64"));
    const buf = await withTimeout(
      download(raw, "buffer", {}, { logger: silentLogger(), reuploadRequest: this.sock.updateMediaMessage }),
      90_000,
    );
    if (!Buffer.isBuffer(buf) || buf.length === 0) throw new Error("WhatsApp no devolvió el archivo.");
    return buf;
  }

  /**
   * Send a photo, video, document, audio or voice note to a chat (bytes, not a
   * URL). A voice note must be Ogg/Opus to play as one on the phone.
   */
  async sendChatFile(
    to: string,
    file: { kind: "image" | "video" | "document" | "audio" | "voice"; bytes: Buffer; mime: string; name?: string; caption?: string; seconds?: number },
  ): Promise<{ id: string }> {
    if (!this.isConnected || !this.sock) throw new Error("WhatsApp no está conectado en este workspace.");
    const caption = file.caption?.trim() || undefined;
    let content: any;
    if (file.kind === "image") content = { image: file.bytes, caption, mimetype: file.mime };
    else if (file.kind === "video") content = { video: file.bytes, caption, mimetype: file.mime };
    else if (file.kind === "voice")
      content = { audio: file.bytes, ptt: true, mimetype: "audio/ogg; codecs=opus", ...(file.seconds ? { seconds: file.seconds } : {}) };
    else if (file.kind === "audio") content = { audio: file.bytes, ptt: false, mimetype: file.mime };
    else content = { document: file.bytes, mimetype: file.mime, fileName: file.name || "archivo", caption };
    const result = await this.sock.sendMessage(toJid(to), content);
    return { id: result?.key?.id ?? "" };
  }

  /**
   * Ask WhatsApp to send the whole contact list again (names as saved in the
   * phone). The names arrive through the usual contact events.
   */
  async refreshContactNames(): Promise<void> {
    if (!this.isConnected || !this.sock) throw new Error("WhatsApp no está conectado.");
    const names = this.baileysMod?.ALL_WA_PATCH_NAMES ?? ["critical_block", "critical_unblock_low", "regular_high", "regular_low", "regular"];
    if (typeof this.sock.resyncAppState !== "function") throw new Error("Esta versión de WhatsApp Web no permite pedir los nombres.");
    await withTimeout(this.sock.resyncAppState(names, true), 120_000);
  }

  /**
   * Contact list from WhatsApp: count it, learn which number is behind each
   * "@lid", and pass on the names (as saved in the phone, else the contact's
   * own profile name) so chats stop showing bare numbers.
   */
  private trackContacts(rows: any[]): void {
    if (!Array.isArray(rows)) return;
    const named: { handle: string; name: string; saved?: boolean }[] = [];
    for (const c of rows) {
      if (c?.id) this.contacts.add(String(c.id));
      const pn = contactPnJid(c);
      const lid = contactLid(c);
      if (pn && lid) this.lidToPn.set(lid, pn);
      const handle = numberFromJid(pn ?? (lid ? this.lidToPn.get(lid) : null));
      const saved = savedContactName(c);
      if (handle && saved) {
        // The name in the brand's own phone wins over the contact's profile name.
        if (this.savedNames.get(handle) !== saved) {
          this.savedNames.set(handle, saved);
          this.names.set(handle, saved);
          named.push({ handle, name: saved, saved: true });
        }
        continue;
      }
      const name = contactName(c);
      if (handle && name && !this.savedNames.has(handle) && this.names.get(handle) !== name) {
        this.names.set(handle, name);
        named.push({ handle, name });
      }
    }
    if (named.length) this.events.onContactNames?.(this.workspaceSlug, named);
    if (this.contacts.size > 0) {
      this.events.onMeta(this.workspaceSlug, { contactsCount: this.contacts.size });
    }
  }

  /** Fetch groups (and current contact count), persist the list, and report counts. */
  async sync(): Promise<{ groupsCount: number; contactsCount: number }> {
    const groups = await this.fetchGroups();
    this.events.onGroups(this.workspaceSlug, groups);
    const contactsCount = this.contacts.size;
    this.events.onMeta(this.workspaceSlug, { groupsCount: groups.length, contactsCount });
    return { groupsCount: groups.length, contactsCount };
  }

  /**
   * Read the participating groups with their subject and member count. Big
   * accounts can time out on the first try, so it retries once. Community
   * "parent" entries are skipped (nobody can write in them) and a group with no
   * subject gets its real name from its metadata instead of showing its id.
   */
  async fetchGroups(): Promise<WhatsappGroup[]> {
    let raw: Record<string, any> | undefined;
    for (let attempt = 1; attempt <= 2 && !raw; attempt++) {
      try {
        raw = await this.sock?.groupFetchAllParticipating?.();
      } catch (err) {
        this.logger.warn(`No se pudieron leer los grupos (intento ${attempt}): ${(err as Error).message}`);
        if (attempt < 2) await new Promise((r) => setTimeout(r, 5_000));
      }
    }
    if (!raw) return [];
    const out: WhatsappGroup[] = [];
    let lookups = 0;
    for (const g of Object.values(raw) as any[]) {
      if (!g?.id || g.isCommunity) continue;
      let subject: string = typeof g.subject === "string" ? g.subject.trim() : "";
      if (!subject && lookups < 25) {
        lookups += 1;
        const meta = await this.sock?.groupMetadata?.(g.id).catch(() => null);
        subject = typeof meta?.subject === "string" ? meta.subject.trim() : "";
      }
      out.push({
        remoteJid: String(g.id),
        subject: subject || "Grupo sin nombre",
        size: Number(g.size ?? g.participants?.length ?? 0),
        description: typeof g.desc === "string" ? g.desc : null,
        onlyAdmins: g.announce === true || g.isCommunityAnnounce === true,
        ownerJid: g.owner ? String(g.owner) : null,
        meAdmin: isAdminIn(g.participants, this.sock?.user),
      });
    }
    return out;
  }

  /** «Solo administradores» changed in some groups → report each change. */
  private onGroupsUpdate(rows: any[]): void {
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r?.id || typeof r.announce !== "boolean") continue;
      this.lockCache.delete(String(r.id));
      this.events.onGroupLock?.(this.workspaceSlug, String(r.id), { closed: r.announce });
    }
  }

  /** Our number promoted/demoted in a group → report whether it is admin now. */
  private onParticipantsUpdate(u: any): void {
    if (!u?.id || (u.action !== "promote" && u.action !== "demote")) return;
    if (!includesMe(u.participants, this.sock?.user)) return;
    this.lockCache.delete(String(u.id));
    this.events.onGroupLock?.(this.workspaceSlug, String(u.id), { meAdmin: u.action === "promote" });
  }

  /** Recent «is it closed / are we admin» answers per group (1 min), to avoid asking per send. */
  private readonly lockCache = new Map<string, { at: number; closed: boolean; meAdmin: boolean }>();

  /**
   * Whether a group is closed («solo administradores») right now and whether
   * our number is an admin there, read from WhatsApp. `fresh` skips the
   * 1-minute cache (used after a send was refused).
   */
  async groupLockState(remoteJid: string, fresh = false): Promise<{ closed: boolean; meAdmin: boolean } | null> {
    if (!this.isConnected || !this.sock?.groupMetadata) return null;
    const jid = remoteJid.includes("@") ? remoteJid : `${remoteJid}@g.us`;
    const hit = this.lockCache.get(jid);
    if (!fresh && hit && Date.now() - hit.at < 60_000) return { closed: hit.closed, meAdmin: hit.meAdmin };
    const meta = await this.sock.groupMetadata(jid).catch(() => null);
    if (!meta) return null;
    const state = {
      closed: meta.announce === true || meta.isCommunityAnnounce === true,
      meAdmin: isAdminIn(meta.participants, this.sock.user),
    };
    this.lockCache.set(jid, { at: Date.now(), ...state });
    return state;
  }

  /** Send a text message. Throws if not connected. */
  async sendText(to: string, text: string): Promise<{ id: string }> {
    if (!this.isConnected || !this.sock) {
      throw new Error("WhatsApp no está conectado en este workspace.");
    }
    const result = await this.sock.sendMessage(toJid(to), { text });
    return { id: result?.key?.id ?? "" };
  }

  /**
   * Send to a group JID, optionally with media (delivered by public URL). Text
   * becomes the caption for image/video, or a separate message for documents.
   */
  async sendToGroup(
    remoteJid: string,
    text: string,
    attachment?: WhatsappAttachment | null,
    mentions?: string[],
  ): Promise<{ id: string }> {
    if (!this.isConnected || !this.sock) {
      throw new Error("WhatsApp no está conectado en este workspace.");
    }
    const jid = remoteJid.includes("@") ? remoteJid : `${remoteJid}@g.us`;
    let content: any;
    if (attachment?.url) {
      const caption = text || undefined;
      // Download the media ourselves (with a timeout, data: URLs included) and
      // hand Baileys a Buffer: its own URL fetch has no timeout and fails
      // silently on some hosts, which showed up as "campaign sent without image".
      let media: Buffer;
      try {
        const cached = this.mediaBytes.get(attachment.url) as Buffer | undefined;
        media = cached ?? (await downloadMedia(attachment.url));
        if (!cached) this.mediaBytes.set(attachment.url, media);
      } catch (err) {
        throw new MediaSendError(`No se pudo descargar la imagen (${(err as Error).message}).`);
      }
      const kind = attachment.kind ?? (attachment.mime?.startsWith("video/") ? "video" : "image");
      if (kind === "image") content = { image: media, caption };
      else if (kind === "video") content = { video: media, caption };
      else
        content = {
          document: media,
          mimetype: attachment.mime ?? "application/octet-stream",
          fileName: attachment.filename ?? "archivo",
          caption,
        };
      if (mentions?.length) content.mentions = mentions;
      try {
        const result = await this.sock.sendMessage(jid, content);
        return { id: result?.key?.id ?? "" };
      } catch (err) {
        const msg = (err as Error).message ?? String(err);
        const hint = /image processing library|sharp|jimp/i.test(msg)
          ? " (falta la librería de imágenes en el servidor: vuelve a ejecutar 'Run NPM Install')"
          : "";
        this.note(`Envío de imagen falló: ${msg}${hint}`, "warn");
        throw new MediaSendError(`La imagen no se pudo enviar: ${msg}${hint}`);
      }
    }
    content = mentions?.length ? { text, mentions } : { text };
    const result = await this.sock.sendMessage(jid, content);
    return { id: result?.key?.id ?? "" };
  }

  /**
   * «@todos» (visible): the message goes with one «@number» per member, and
   * WhatsApp notifies each of them. Our own number is left out. Members are
   * read from WhatsApp right now; `max` caps how many get mentioned.
   */
  async sendMentioningAll(
    remoteJid: string,
    text: string,
    attachment: WhatsappAttachment | null | undefined,
    max: number,
  ): Promise<{ id: string; mentioned: number }> {
    if (!this.isConnected || !this.sock) throw new Error("WhatsApp no está conectado en este workspace.");
    const jid = remoteJid.includes("@") ? remoteJid : `${remoteJid}@g.us`;
    const meta = await this.sock.groupMetadata(jid);
    const members = mentionTargets(meta?.participants, this.sock.user);
    if (members.length > max) throw new Error(`El grupo tiene ${members.length} miembros; @todos se permite hasta ${max}.`);
    const body = withMentionList(text, members.map((m) => m.user));
    const res = await this.sendToGroup(jid, body, attachment, members.map((m) => m.jid));
    return { ...res, mentioned: members.length };
  }

  /**
   * Send media (or text) to any target — a group JID (`…@g.us`), a full JID, or
   * a bare phone number (routed to `…@s.whatsapp.net`).
   */
  async sendMedia(
    to: string,
    text: string,
    attachment?: WhatsappAttachment | null,
  ): Promise<{ id: string }> {
    // toJid keeps group/full JIDs as-is and maps a bare number to s.whatsapp.net.
    return this.sendToGroup(toJid(to), text, attachment);
  }

  /** Contact JIDs (`…@s.whatsapp.net`) tracked for this session. */
  contactJids(): string[] {
    return [...this.contacts].filter((jid) => jid.endsWith("@s.whatsapp.net"));
  }

  /**
   * Publish to the account's WhatsApp Status (Estados). Sends to the special
   * `status@broadcast` JID with the tracked contacts as the audience — WhatsApp
   * only delivers a status to the JIDs passed in `statusJidList`. Text-only
   * statuses render on a colored card; an image/video status uses the text as
   * its caption.
   */
  async postStatus(text: string, attachment?: WhatsappAttachment | null): Promise<{ id: string }> {
    if (!this.isConnected || !this.sock) {
      throw new Error("WhatsApp no está conectado en este workspace.");
    }
    // WhatsApp only delivers a status to the JIDs in `statusJidList` (your
    // contacts). If none synced yet, the status would post to nobody and look
    // like it "didn't publish" — fail loudly with an actionable message instead.
    // We intentionally do NOT fall back to group members (broadcasting a status
    // to strangers is spammy and a ban risk).
    const statusJidList = this.contactJids();
    if (statusJidList.length === 0) {
      throw new Error(
        "Sin destinatarios para el Estado: tus contactos aún no se sincronizaron. " +
          "Abre WhatsApp en el teléfono, recibe/envía algún mensaje para que se sincronicen " +
          "los contactos, pulsa «Sincronizar» en Conexiones y reintenta.",
      );
    }
    let content: any;
    if (attachment?.url) {
      const caption = text || undefined;
      if (attachment.kind === "video") content = { video: { url: attachment.url }, caption };
      else content = { image: { url: attachment.url }, caption };
    } else {
      // Colored text status card (font 3 = a neutral, readable default).
      content = { text, backgroundColor: "#0B3D2E", font: 3 };
    }
    const result = await this.sock.sendMessage("status@broadcast", content, {
      statusJidList,
      broadcast: true,
    });
    return { id: result?.key?.id ?? "" };
  }

  /** Log out: closes the socket and clears stored credentials. */
  async logout(): Promise<void> {
    this.manualStop = true;
    this.note("Desconectar pulsado: cerrando sesión y borrando credenciales.");
    // Cancel any pending backoff retry so we don't reconnect after logout.
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    this.lastError = null;
    try {
      await this.sock?.logout?.();
    } catch {
      /* ignore */
    }
    this.sessions.deleteSession(this.workspaceSlug);
    this.sock = null;
    this.contacts.clear();
    this.stopHeartbeat();
    this.setStatus("disconnected");
  }
}

/** Tiny TTL cache with the get/set/del/flushAll shape Baileys expects for `mediaCache`. */
class MemoryCache {
  private readonly items = new Map<string, { value: unknown; at: number }>();
  constructor(private readonly ttlMs: number) {}
  get<T = unknown>(key: string): T | undefined {
    const hit = this.items.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > this.ttlMs) {
      this.items.delete(key);
      return undefined;
    }
    return hit.value as T;
  }
  set(key: string, value: unknown): void {
    this.items.set(key, { value, at: Date.now() });
  }
  del(key: string): void {
    this.items.delete(key);
  }
  flushAll(): void {
    this.items.clear();
  }
}

/**
 * Thrown when the MEDIA part of a send fails (download or WhatsApp rejecting
 * the file). Callers can fall back to a text-only send and report the reason.
 */
export class MediaSendError extends Error {
  readonly mediaFailed = true;
  constructor(message: string) {
    super(message);
    this.name = "MediaSendError";
  }
}

/** Fetch a media URL (or decode a data: URL) into a Buffer, with a timeout. */
export async function downloadMedia(url: string, timeoutMs = 25_000): Promise<Buffer> {
  if (url.startsWith("data:")) {
    const comma = url.indexOf(",");
    if (comma === -1) throw new Error("data URL inválida");
    return Buffer.from(url.slice(comma + 1), "base64");
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow" });
    if (!res.ok) throw new Error(`HTTP ${res.status} al descargar ${url.slice(0, 80)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) throw new Error("archivo vacío");
    return buf;
  } catch (err) {
    if ((err as Error).name === "AbortError") throw new Error(`tiempo de espera agotado (${timeoutMs / 1000}s)`);
    throw err;
  } finally {
    clearTimeout(t);
  }
}

/** Lock heartbeat cadence (must stay well under the lock TTL). */
const HEARTBEAT_MS = 20_000;
/** Max wait for stored credentials to open before pairing fresh (user-initiated). */
const RESUME_TIMEOUT_MS = 40_000;
/** Cap on the WhatsApp Web version lookup (the fetch itself has no timeout). */
const VERSION_LOOKUP_TIMEOUT_MS = 6_000;

function withTimeout<T>(p: Promise<T> | undefined, ms: number): Promise<T | undefined> {
  if (!p) return Promise.resolve(undefined);
  return new Promise<T | undefined>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout tras ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
