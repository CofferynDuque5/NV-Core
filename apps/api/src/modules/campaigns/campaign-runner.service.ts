import { randomUUID } from "node:crypto";
import { DEMO_SLUG } from "../demo/demo-slug";

import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Campaign as PCampaign, Prisma } from "@prisma/client";

import type { AppConfig } from "../../config/configuration";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditLogger } from "../../common/audit-logger.service";
import { WorkspaceAccessService } from "../../common/access/workspace-access.service";
import { EventBus } from "../../core/events/event-bus.service";
import { JobManager } from "../../core/jobs/job-manager.service";
import { ProviderManager } from "../../providers/provider-manager.service";
import { NotificationsService } from "../notifications/notifications.module";
import type {
  MediaAttachment,
  ProviderId,
  PublishInput,
  PublishResult,
} from "../../providers/provider.types";
import { builtinVars, renderTemplate } from "./render";
import { campaignItems, itemsHaveImage } from "./campaign-items";
import {
  campaignFooter,
  explainError,
  summarizeSkips,
  groupPostingProblems,
  priceForGroup,
  usesPriceVar,
  withFooter,
  type SocialLink,
} from "@nv/domain";
import { reserveAccountTurn, resolvePacing, pacingDelay, type PacingOptions } from "./pacing";
import { inDateRange, wallClock } from "./date-range";
import {
  effectiveHours,
  inSendWindow,
  minutesUntilOpen,
  SEND_CONFIRM_MODES,
  scheduleTimeZone,
  sendHoursLabel,
  type SendConfirmMode,
  type SendSettings,
} from "@nv/domain";
import { zonedMidnight } from "../reports/weekly-report";
import {
  MENTION_ALL_MAX_MEMBERS,
  mentionAllApplies,
  messageMentionsAll,
  withoutMentionToken,
  asLockWindow,
  isTimedLock,
  lockedForUs,
  lockWindowLabel,
  minutesUntilLockOpens,
  type LockWindow,
} from "@nv/domain";
import { WhatsappService } from "../whatsapp/whatsapp.service";
import type { GroupLockState } from "../whatsapp/group-lock";
import { describeSendPace } from "./pacing";

const TICK_MS = 30_000;
/** First tick soon after boot: a cPanel app that slept wakes up and catches up. */
const FIRST_TICK_MS = 8_000;
/**
 * Right after a (re)start WhatsApp/Telegram take a few seconds to reconnect.
 * During this window a due slot whose channel is still «connecting» waits for
 * the next tick instead of being claimed and failing every send.
 */
const WARMUP_S = 10 * 60;
/** How long «Enviar ahora» waits for a reconnecting channel before refusing. */
const CONNECT_WAIT_MS = 20_000;
/** Minimum spacing between two runs of the same campaign (double click / retries). */
const RUN_GUARD_MS = 90_000;
/** Historial marker while a send to a chat is in progress (replaced by the outcome). */
const IN_FLIGHT = "en curso…";
/**
 * Outcome written over an "en curso" marker whose process died mid-send. The
 * provider may or may not have delivered it, so it is NOT resent (a duplicate
 * in a chat is worse than a gap) and NOT shown as a success.
 */
export const UNCONFIRMED =
  "Sin confirmar: el servidor se reinició durante este envío. No se reenvió para evitar duplicados; revisa el chat.";
/** An "en curso" marker older than this belongs to a dead process (a single send never takes this long). */
const ORPHAN_MARKER_MS = 30 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const todayKey = () => new Date().toISOString().slice(0, 10);

type Attachment = { url?: string; kind?: string; mime?: string | null; filename?: string | null };

/** Payload of a `campaign.run` job. `runKey` is the idempotency key of the run. */
export interface CampaignRunPayload {
  workspaceSlug: string;
  campaignId: string;
  runKey?: string;
  /** Set by the recovery sweep: continue an interrupted run instead of starting one. */
  resume?: boolean;
  /** «Reintentar fallidos»: only these groups; no social posts or Status. */
  onlyGroups?: string[];
}

/** What a run actually did — a skipped run is reported as such, never as a success. */
export type CampaignRunOutcome =
  | { status: "completed"; ok: boolean; sent: number; failed: number }
  | { status: "paused" }
  | { status: "skipped"; reason: string };

/** Idempotency key of a scheduled slot: once → "once:<scheduleAt>", recurring → the slot itself. */
export function slotRunKey(slot: string, scheduleAt: string | null | undefined): string {
  return slot === "once" ? `once:${scheduleAt ?? ""}` : slot;
}

/** Pause between the products sent to the same group (3–6 s). */
const itemGapMs = () => {
  const env = process.env.CAMPAIGN_ITEM_GAP_MS;
  if (env !== undefined && env !== "") return Math.max(0, Number(env) || 0);
  return 3000 + Math.floor(Math.random() * 3000);
};

/**
 * Whether the group's number/account is one the campaign sends from (an empty
 * list means every number of the brand).
 */
export function lineAllowed(
  campaign: { waLines?: number[] | null; tgLines?: number[] | null },
  group: { channel: string; waLine?: number | null; tgLine?: number | null },
): boolean {
  const tg = group.channel === "tg";
  const allowed = (tg ? campaign.tgLines : campaign.waLines) ?? [];
  if (allowed.length === 0) return true;
  return allowed.includes((tg ? group.tgLine : group.waLine) ?? 1);
}

/**
 * Last-resort limit for one send through any channel: a provider that never
 * answers must not hold the whole campaign on one group.
 */
function sendWithLimit<T>(p: Promise<T>, channel: string): Promise<T> {
  const SEND_LIMIT_MS = Math.max(1_000, Number(process.env.CAMPAIGN_SEND_TIMEOUT_MS ?? 4 * 60_000));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${channel} no respondió en ${Math.round(SEND_LIMIT_MS / 1000)} s.`)),
      SEND_LIMIT_MS,
    );
  });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
/** Notice key of a send: dueSlot's slot, or «once:<datetime>» for a one-time send. */
export function confirmKey(c: Pick<PCampaign, "scheduleAt">, slot: string): string {
  return slot === "once" ? `once:${c.scheduleAt ?? ""}` : slot;
}
const TARGET_LABEL: Record<string, string> = {
  fb: "Facebook",
  ig: "Instagram",
  facebook: "Facebook",
  instagram: "Instagram",
  status: "Estado de WhatsApp",
  wa_status: "Estado de WhatsApp",
};
/** Successful places named one by one in the end-of-run notice. */
const MAX_SUCCESS_NAMES = 60;
const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === "P2002";

/**
 * Evaluates scheduled campaigns on a tick and dispatches each due campaign as a
 * Job (Job Manager → Queue Manager) so execution is async, retried and tracked.
 *
 * Delivery ALWAYS goes through the ProviderManager — this service never touches
 * WhatsApp/Meta directly. On completion it publishes a `campaign.completed`
 * event on the Event Bus (which n8n can orchestrate on).
 */
@Injectable()
export class CampaignRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CampaignRunner.name);
  /**
   * How late a daily/weekly slot may still fire (catch-up window). A locally
   * hosted app isn't always running at the exact scheduled minute; within this
   * window it sends when it comes online. Beyond it, the slot waits for next day.
   */
  private static readonly CATCHUP_MS = 3 * 60 * 60 * 1000; // 3h
  /** Anti-ban pacing between bulk sends (jittered window + periodic cool-down). */
  private readonly pacing: PacingOptions;
  private readonly retryBaseMs: number;
  private readonly maxAttempts: number;
  /**
   * A run whose heartbeat is older than this is considered dead (process
   * restarted / crashed) and is resumed by the next tick. Must exceed the
   * longest legit gap between heartbeats: pacing cool-down + a send with retries.
   */
  private readonly staleRunMs: number;
  /** One «minute» of a between-batches pause (tests shorten it). */
  private readonly batchMinuteMs: number;
  private timer?: NodeJS.Timeout;
  private firstTick?: NodeJS.Timeout;

  constructor(
    config: ConfigService<AppConfig, true>,
    private readonly prisma: PrismaService,
    private readonly providers: ProviderManager,
    private readonly jobs: JobManager,
    private readonly events: EventBus,
    private readonly audit: AuditLogger,
    private readonly notifications: NotificationsService,
    @Optional() private readonly access?: WorkspaceAccessService,
    /** Reads whether a WhatsApp group is closed («solo administradores») right before sending. */
    @Optional() private readonly whatsapp?: WhatsappService,
  ) {
    this.pacing = resolvePacing(process.env);
    // Retry policy for transient/rate-limited sends (exponential backoff).
    this.retryBaseMs = Number(process.env.WHATSAPP_RETRY_BASE_MS ?? 1000);
    this.maxAttempts = Math.max(1, Number(process.env.WHATSAPP_MAX_ATTEMPTS ?? 3));
    this.staleRunMs = Math.max(60_000, Number(process.env.CAMPAIGN_RUN_STALE_MS ?? 10 * 60 * 1000));
    this.batchMinuteMs = Math.max(1, Number(process.env.CAMPAIGN_BATCH_MINUTE_MS ?? 60_000));
    void config; // reserved for future tuning
  }

  /**
   * Run a send that throws (WhatsApp), retrying with exponential backoff only
   * when the thrown error is classified `retriable` (rate-limit / transient).
   * Non-retriable errors (auth, media, recipient) fail fast — retrying them
   * would only burn quota and delay the operator's alert.
   */
  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        const retriable = Boolean((err as { retriable?: boolean })?.retriable);
        if (!retriable || attempt === this.maxAttempts - 1) throw err;
        await sleep(this.retryBaseMs * 2 ** attempt);
      }
    }
    throw lastErr;
  }

  /**
   * Run a publish that returns a result (Meta), retrying with backoff while the
   * result is a failure flagged `retriable`. Returns the final result either way.
   */
  private async publishWithRetry(
    workspaceSlug: string,
    target: "facebook" | "instagram",
    input: PublishInput,
  ): Promise<PublishResult> {
    let result = await this.providers.publish(workspaceSlug, target, input);
    for (let attempt = 1; attempt < this.maxAttempts && !result.ok && result.retriable; attempt++) {
      await sleep(this.retryBaseMs * 2 ** (attempt - 1));
      result = await this.providers.publish(workspaceSlug, target, input);
    }
    return result;
  }

  onModuleInit(): void {
    // The actual execution runs as a job (async + retries + state).
    this.jobs.register("campaign.run", async (payload, ctx) => {
      const p = payload as CampaignRunPayload;
      // A retry (attempt > 1) continues the same run key: chats already claimed
      // by the failed attempt are skipped, the rest are sent.
      return this.run(p.workspaceSlug, p.campaignId, {
        runKey: p.runKey,
        resume: p.resume,
        attempt: ctx?.attempt,
        onlyGroups: p.onlyGroups,
      });
    });

    if (!this.prisma.enabled) {
      this.logger.log("CampaignRunner inactivo (sin base de datos).");
      return;
    }
    // Un fallo puntual (p. ej. la base de datos no responde un instante) no debe
    // tumbar el proceso entero: se registra y se reintenta en el siguiente tick.
    this.timer = setInterval(
      () =>
        void this.tick().catch((err: unknown) =>
          this.logger.warn(`Tick del runner falló: ${(err as Error).message}`),
        ),
      TICK_MS,
    );
    this.firstTick = setTimeout(
      () =>
        void this.tick().catch((err: unknown) =>
          this.logger.warn(`Tick del runner falló: ${(err as Error).message}`),
        ),
      FIRST_TICK_MS,
    );
    this.firstTick.unref?.();
    this.logger.log(`CampaignRunner activo (cada ${TICK_MS / 1000}s).`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.firstTick) clearTimeout(this.firstTick);
  }

  /** Messaging channels a campaign sends through (groups and WhatsApp status). */
  private messagingChannels(c: Pick<PCampaign, "channels" | "postToWaStatus">): ProviderId[] {
    const ch = (c.channels as string[] | null) ?? [];
    const ids: ProviderId[] = [];
    if (ch.includes("wa") || c.postToWaStatus) ids.push("whatsapp");
    if (ch.includes("tg")) ids.push("telegram");
    return ids;
  }

  /** True while one of the campaign's channels is still reconnecting after a boot. */
  async warmingUp(
    c: Pick<PCampaign, "workspaceSlug" | "channels" | "postToWaStatus">,
    uptimeS = process.uptime(),
  ): Promise<boolean> {
    if (uptimeS > WARMUP_S) return false;
    for (const id of this.messagingChannels(c)) {
      const st = await this.providers.status(c.workspaceSlug, id).catch(() => null);
      if (st?.state === "connecting") return true;
    }
    return false;
  }

  /**
   * The due time-slot for a campaign at `now`, or null if it shouldn't run.
   * - "once": sentinel "once" when its datetime has passed and it's still scheduled.
   * - "daily"/"weekly": fires a slot whose time has ARRIVED today, once per slot
   *   per day. Uses a catch-up window (not an exact-minute match) so a locally
   *   hosted app that wasn't running at the exact minute — e.g. the PC turned on
   *   a few minutes late — still sends when it comes online. Slots older than the
   *   window are skipped (they fire again the next day) to avoid odd-hour sends.
   */
  private dueSlot(c: PCampaign, now: Date, tz?: string | null): string | null {
    if (c.status === "pausada" || c.status === "completada") return null;
    const at = c.scheduleAt ?? "";
    if (c.scheduleType === "once") {
      return c.status === "programada" && Boolean(at) && new Date(at).getTime() <= now.getTime()
        ? "once"
        : null;
    }
    // Times are the brand's wall clock (its zone), not the server's: a cPanel
    // server in another country would otherwise send hours early or late.
    const clock = wallClock(now, tz);
    // «Desde / hasta»: outside the campaign's date range nothing is sent.
    if (!inDateRange(clock.day, c.startDate, c.endDate)) return null;
    if (c.scheduleType === "weekly" && !(c.scheduleDays ?? []).includes(clock.weekday)) return null;
    const times = c.scheduleTimes?.length ? c.scheduleTimes : at ? [at] : [];
    for (const t of times) {
      const [h, m] = String(t).split(":").map(Number);
      if (Number.isNaN(h) || Number.isNaN(m)) continue;
      const elapsed = (clock.minutes - (h * 60 + m)) * 60_000;
      if (elapsed < 0 || elapsed > CampaignRunner.CATCHUP_MS) continue; // not yet, or too old
      // Keyed by the brand's own day: a UTC day here re-fired a slot when UTC
      // midnight fell inside the catch-up window (duplicate send).
      const slot = `${clock.day}T${t}`;
      if (c.lastRunSlot !== slot) return slot; // due today and not yet run
    }
    return null;
  }

  private async tick(): Promise<void> {
    const now = new Date();
    await this.recoverInterruptedRuns(now);
    await this.finishEndedRanges(now);
    await this.dispatchPending(now);
    const candidates = await this.prisma.campaign.findMany({
      where: { status: { in: ["programada", "activa"] }, workspaceSlug: { not: DEMO_SLUG } },
    });
    const zones = await this.timeZones(candidates.map((c) => c.workspaceSlug));
    const confirm = await this.confirmSettings(candidates.map((c) => c.workspaceSlug));
    await this.sendPreNotices(now, candidates, zones, confirm).catch((err: unknown) =>
      this.logger.warn(`Avisos previos fallaron: ${(err as Error).message}`),
    );
    for (const c of candidates) {
      const slot = this.dueSlot(c, now, zones.get(c.workspaceSlug));
      if (!slot) continue;
      // «No enviar» / «Solo con confirmación»: re-read, the notice may have just been answered.
      const key = confirmKey(c, slot);
      const mode = confirm.get(c.workspaceSlug)?.mode ?? "notify";
      if (mode !== "off") {
        const fresh = await this.prisma.campaign.findUnique({
          where: { id: c.id },
          select: { confirmSlot: true, confirmState: true },
        });
        const answered = fresh?.confirmSlot === key ? fresh.confirmState : null;
        if (answered === "skipped") continue;
        if (mode === "require" && answered !== "confirmed") continue;
      }
      if (await this.warmingUp(c)) {
        this.logger.log(
          `Campaña "${c.name}": su canal aún se está conectando; se envía en el próximo turno.`,
        );
        continue;
      }
      // SEGURO DE ENVÍO ÚNICO (atómico): en hosting con varias copias de la app
      // (Passenger levanta varios procesos) todas evaluaban la misma campaña a la
      // vez y la lanzaban por duplicado en el mismo instante. Aquí solo UN proceso
      // gana la "reserva" del turno (updateMany condicional); los demás ven
      // count=0 y no envían nada.
      const claim =
        slot === "once"
          ? await this.prisma.campaign.updateMany({
              where: { id: c.id, status: "programada" },
              data: { status: "activa", lastRunDay: todayKey() },
            })
          : await this.prisma.campaign.updateMany({
              // «NOT lastRunSlot = slot» never matches a NULL lastRunSlot in SQL:
              // a daily/weekly campaign that never ran was skipped for ever.
              where: { id: c.id, OR: [{ lastRunSlot: null }, { lastRunSlot: { not: slot } }] },
              data: { lastRunSlot: slot },
            });
      if (claim.count !== 1) continue; // otro proceso ya la reservó
      this.logger.log(`Encolando campaña "${c.name}" (${c.workspaceSlug}) — franja ${slot}.`);
      const payload: CampaignRunPayload = {
        workspaceSlug: c.workspaceSlug,
        campaignId: c.id,
        runKey: slotRunKey(slot, c.scheduleAt),
      };
      await this.jobs.dispatch("campaign.run", c.workspaceSlug, payload);
    }
  }

  /**
   * Groups a run left waiting for their sending hours: once their time comes
   * (pendingAt), a run sends to just those groups. One process claims each
   * batch atomically; a campaign that is paused or mid-run waits.
   */
  async dispatchPending(now = new Date()): Promise<number> {
    if (!this.prisma.enabled) return 0;
    const due = await this.prisma.campaign.findMany({
      where: {
        pendingAt: { not: null, lte: now },
        status: { not: "pausada" },
        runKey: null,
        workspaceSlug: { not: DEMO_SLUG },
        OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(now.getTime() - RUN_GUARD_MS) } }],
      },
      select: { id: true, workspaceSlug: true, name: true, pendingGroups: true, pendingAt: true },
    });
    let n = 0;
    for (const c of due) {
      const claim = await this.prisma.campaign.updateMany({
        where: { id: c.id, pendingAt: c.pendingAt, runKey: null },
        data: { pendingAt: null, pendingGroups: [] },
      });
      if (claim.count !== 1 || c.pendingGroups.length === 0) continue;
      this.logger.log(`Campaña "${c.name}": ${c.pendingGroups.length} grupos llegaron a su horario.`);
      const payload: CampaignRunPayload = {
        workspaceSlug: c.workspaceSlug,
        campaignId: c.id,
        runKey: `pending:${c.id}:${now.toISOString()}`,
        onlyGroups: c.pendingGroups,
      };
      await this.jobs.dispatch("campaign.run", c.workspaceSlug, payload);
      n++;
    }
    return n;
  }

  /** Keep groups waiting for their hours (merged with any already waiting). */
  private async savePending(campaignId: string, groupIds: string[], at: Date): Promise<void> {
    const cur = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { pendingGroups: true, pendingAt: true },
    });
    const groups = [...new Set([...(cur?.pendingGroups ?? []), ...groupIds])];
    const when = cur?.pendingAt && cur.pendingAt < at ? cur.pendingAt : at;
    await this.prisma.campaign.update({
      where: { id: campaignId },
      data: { pendingGroups: groups, pendingAt: when },
    });
  }

  /** The brand's sending hours and default per-group daily limit. */
  private async sendSettings(workspaceSlug: string): Promise<SendSettings> {
    const row = await Promise.resolve()
      .then(() =>
        this.prisma.workspaceSettings?.findUnique({
          where: { workspaceSlug },
          select: { sendFrom: true, sendUntil: true, groupMaxPerDay: true },
        }),
      )
      .catch(() => null);
    return { sendFrom: row?.sendFrom ?? null, sendUntil: row?.sendUntil ?? null, groupMaxPerDay: row?.groupMaxPerDay ?? null };
  }

  /**
   * Wait between batches without looking dead: the heartbeat is refreshed
   * every ≤30 s and «Pausar» is honoured during the wait.
   */
  private async batchPause(campaignId: string, runKey: string, ms: number): Promise<"ok" | "paused" | "lost"> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await sleep(Math.min(30_000, end - Date.now()));
      const fresh = await this.prisma.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
      if (fresh?.status === "pausada") return "paused";
      const alive = await this.prisma.campaign.updateMany({
        where: { id: campaignId, runKey },
        data: { runHeartbeatAt: new Date() },
      });
      if (alive.count !== 1) return "lost";
    }
    return "ok";
  }

  /** Each brand's «aviso antes de enviar» mode and how many minutes before. */
  async confirmSettings(slugs: string[]): Promise<Map<string, { mode: SendConfirmMode; leadMin: number }>> {
    const unique = [...new Set(slugs)];
    const rows = unique.length
      ? await this.prisma.workspaceSettings.findMany({
          where: { workspaceSlug: { in: unique } },
          select: { workspaceSlug: true, sendConfirm: true, sendConfirmLeadMin: true },
        })
      : [];
    const saved = new Map(rows.map((r) => [r.workspaceSlug, r]));
    return new Map(
      unique.map((s) => {
        const r = saved.get(s);
        const mode = (SEND_CONFIRM_MODES as readonly string[]).includes(r?.sendConfirm ?? "")
          ? (r!.sendConfirm as SendConfirmMode)
          : "notify";
        return [s, { mode, leadMin: r?.sendConfirmLeadMin ?? 15 }];
      }),
    );
  }

  /**
   * The next scheduled send of a campaign that falls within `leadMs` from now
   * (or is due and not yet sent): its slot (as dueSlot names it), its notice
   * key and when it fires.
   */
  upcomingSend(c: PCampaign, now: Date, tz: string, leadMs: number): { slot: string; key: string; at: Date } | null {
    if (c.status !== "programada" && c.status !== "activa") return null;
    if (c.scheduleType === "once") {
      if (c.status !== "programada" || !c.scheduleAt) return null;
      const at = new Date(c.scheduleAt);
      if (Number.isNaN(at.getTime()) || at.getTime() - now.getTime() > leadMs) return null;
      return { slot: "once", key: confirmKey(c, "once"), at };
    }
    if (c.scheduleType !== "daily" && c.scheduleType !== "weekly") return null;
    const times = c.scheduleTimes?.length ? c.scheduleTimes : c.scheduleAt ? [c.scheduleAt] : [];
    const today = wallClock(now, tz).day;
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    let best: { slot: string; key: string; at: Date } | null = null;
    for (const day of [today, tomorrow]) {
      if (!inDateRange(day, c.startDate, c.endDate)) continue;
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      if (c.scheduleType === "weekly" && !(c.scheduleDays ?? []).includes(weekday)) continue;
      const midnight = zonedMidnight(day, tz).getTime();
      for (const t of times) {
        const [h, m] = String(t).split(":").map(Number);
        if (Number.isNaN(h) || Number.isNaN(m)) continue;
        const at = midnight + (h! * 60 + m!) * 60_000;
        const d = at - now.getTime();
        if (d > leadMs || d < -CampaignRunner.CATCHUP_MS) continue;
        const slot = `${day}T${t}`;
        if (c.lastRunSlot === slot) continue;
        if (!best || at < best.at.getTime()) best = { slot, key: slot, at: new Date(at) };
      }
    }
    return best;
  }

  /**
   * AVISO ANTES DE ENVIAR: some minutes before each scheduled send, the team
   * gets a notice with what is about to go out (groups, channels, anti-ban
   * pace) and the buttons «Confirmar» / «No enviar». One notice per send,
   * claimed atomically so two processes never post it twice.
   */
  async sendPreNotices(
    now: Date,
    candidates: PCampaign[],
    zones: Map<string, string>,
    confirm: Map<string, { mode: SendConfirmMode; leadMin: number }>,
  ): Promise<number> {
    let n = 0;
    for (const c of candidates) {
      const cfg = confirm.get(c.workspaceSlug);
      if (!cfg || cfg.mode === "off") continue;
      const tz = zones.get(c.workspaceSlug) ?? "America/Caracas";
      const up = this.upcomingSend(c, now, tz, cfg.leadMin * 60_000);
      if (!up || c.confirmSlot === up.key) continue;
      const claim = await this.prisma.campaign.updateMany({
        where: { id: c.id, OR: [{ confirmSlot: null }, { confirmSlot: { not: up.key } }] },
        data: { confirmSlot: up.key, confirmState: "pending", confirmFor: up.at },
      });
      if (claim.count !== 1) continue;
      const targets = await this.prisma.campaignTarget.findMany({
        where: { campaignId: c.id },
        select: { group: { select: { channel: true, excluded: true, workspaceSlug: true } } },
      });
      const groups = targets.map((t) => t.group).filter((g) => g && g.workspaceSlug === c.workspaceSlug && !g.excluded);
      const tg = groups.filter((g) => g!.channel === "tg").length;
      const wa = groups.length - tg;
      const hhmm = new Intl.DateTimeFormat("es", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(up.at);
      const where = [wa ? `${wa} de WhatsApp` : "", tg ? `${tg} de Telegram` : ""].filter(Boolean).join(" y ");
      const social = (c.channels as string[] | null)?.filter((x) => x === "fb" || x === "ig") ?? [];
      const pace = describeSendPace(groups.length, this.pacing, c.batchSize, c.batchPauseMin);
      const meta = [
        groups.length ? `Va a ${groups.length} ${groups.length === 1 ? "grupo" : "grupos"} (${where}).` : "No tiene grupos.",
        social.length ? `También se publica en ${social.map((x) => (x === "fb" ? "Facebook" : "Instagram")).join(" e ")}.` : "",
        groups.length ? `Envío anti-ban: ${pace}` : "",
        cfg.mode === "require"
          ? "Solo sale si pulsas «Confirmar envío»."
          : "Si no respondes, sale a su hora. Pulsa «No enviar» para saltar este envío.",
      ]
        .filter(Boolean)
        .join(" ");
      await this.notifications
        .create(c.workspaceSlug, {
          type: "warning",
          title: `Campaña «${c.name}» sale a las ${hhmm}`,
          meta,
          actions: { type: "campaign-confirm", campaignId: c.id, slot: up.key, state: "pending" },
        })
        .catch(() => undefined);
      n++;
    }
    return n;
  }

  /**
   * «Confirmar envío» / «No enviar» on the notice. «No enviar» skips only that
   * send: a daily/weekly campaign keeps its next times, a one-time campaign
   * is paused. A send that already started can only be paused.
   */
  async decideSend(
    workspaceSlug: string,
    campaignId: string,
    slot: string,
    decision: "confirm" | "skip",
    by: string,
  ): Promise<{ state: "confirmed" | "skipped" }> {
    const c = await this.prisma.campaign.findFirst({ where: { id: campaignId, workspaceSlug } });
    if (!c) throw new NotFoundException("Campaña no encontrada.");
    if (c.confirmSlot !== slot) {
      throw new ConflictException("Ese envío ya pasó o la campaña cambió de horario.");
    }
    const started = slot.startsWith("once:") ? c.status !== "programada" : c.lastRunSlot === slot;
    if (started) {
      throw new ConflictException(
        decision === "skip"
          ? "Ese envío ya empezó. Usa «Pausar» en Campañas para detenerlo."
          : "Ese envío ya empezó.",
      );
    }
    const state = decision === "confirm" ? "confirmed" : "skipped";
    const data: Prisma.CampaignUpdateManyMutationInput = { confirmState: state };
    if (decision === "skip") {
      if (slot.startsWith("once:")) data.status = "pausada";
      else data.lastRunSlot = slot; // this time is taken: the runner skips it
    }
    const { count } = await this.prisma.campaign.updateMany({
      where: {
        id: campaignId,
        confirmSlot: slot,
        ...(slot.startsWith("once:")
          ? { status: "programada" }
          : { OR: [{ lastRunSlot: null }, { lastRunSlot: { not: slot } }] }),
      },
      data,
    });
    if (count !== 1) throw new ConflictException("Ese envío ya empezó.");
    await this.notifications.answerCampaignNotice(workspaceSlug, campaignId, slot, state, by);
    await this.audit.record(workspaceSlug, by, decision === "confirm" ? "campaign.send_confirmed" : "campaign.send_skipped", campaignId);
    return { state };
  }

  /** Each brand's schedule zone (its saved zone, else the default for schedules). */
  async timeZones(slugs: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(slugs)];
    const rows = unique.length
      ? await this.prisma.workspaceSettings.findMany({
          where: { workspaceSlug: { in: unique } },
          select: { workspaceSlug: true, timeZone: true },
        })
      : [];
    const saved = new Map(rows.map((r) => [r.workspaceSlug, r.timeZone]));
    return new Map(
      unique.map((s) => [s, scheduleTimeZone(saved.get(s), process.env.SCHEDULE_TIME_ZONE)]),
    );
  }

  /**
   * A daily/weekly campaign whose «hasta» day has passed is done: mark it
   * completed (once nothing is in flight) and tell the team.
   */
  async finishEndedRanges(now = new Date()): Promise<number> {
    if (!this.prisma.enabled) return 0;
    const ended = await this.prisma.campaign.findMany({
      where: {
        status: { in: ["programada", "activa"] },
        scheduleType: { in: ["daily", "weekly"] },
        // Earliest possible «today» anywhere (UTC+14): the brand's own day is checked below.
        endDate: { not: null, lt: wallClock(new Date(now.getTime() + 14 * 3_600_000), "UTC").day },
        runKey: null,
      },
      select: { id: true, workspaceSlug: true, name: true, endDate: true },
    });
    const zones = await this.timeZones(ended.map((c) => c.workspaceSlug));
    let done = 0;
    for (const c of ended) {
      if (!(c.endDate! < wallClock(now, zones.get(c.workspaceSlug)).day)) continue;
      const { count } = await this.prisma.campaign.updateMany({
        where: { id: c.id, status: { in: ["programada", "activa"] }, runKey: null },
        data: { status: "completada" },
      });
      if (count !== 1) continue;
      done++;
      await this.audit.record(c.workspaceSlug, "system", "campaign.range_ended", c.id);
      try {
        await this.notifications.create(c.workspaceSlug, {
          type: "info",
          title: `Campaña «${c.name}» terminada`,
          meta: `Llegó a su fecha final (${c.endDate}). Puedes duplicarla para repetirla.`,
        });
      } catch {
        /* a failed notice never blocks the sweep */
      }
    }
    return done;
  }

  /**
   * RECUPERACIÓN TRAS REINICIO. Sin Redis (cPanel) los jobs viven en memoria:
   * si el proceso se reinicia a mitad de una campaña, la ejecución se perdía,
   * la campaña "once" quedaba "activa" para siempre y los chats pendientes no
   * recibían nada, sin rastro en el Historial. Aquí:
   * 1. Las marcas «en curso» huérfanas pasan a «sin confirmar» (no éxito, no reenvío).
   * 2. Las ejecuciones con latido vencido se reanudan con la MISMA clave: los
   *    chats ya reclamados se saltan y solo se envía a los pendientes.
   */
  async recoverInterruptedRuns(now = new Date()): Promise<number> {
    if (!this.prisma.enabled) return 0;
    await this.prisma.sendLog.updateMany({
      where: { error: IN_FLIGHT, createdAt: { lt: new Date(now.getTime() - ORPHAN_MARKER_MS) } },
      data: { ok: false, error: UNCONFIRMED },
    });
    const stalled = await this.prisma.campaign.findMany({
      where: {
        runKey: { not: null },
        runHeartbeatAt: { lt: new Date(now.getTime() - this.staleRunMs) },
      },
    });
    let resumed = 0;
    for (const c of stalled) {
      const runKey = c.runKey!;
      // Lo que estaba en curso cuando murió el proceso queda «sin confirmar».
      await this.prisma.sendLog.updateMany({
        where: { campaignId: c.id, runKey, error: IN_FLIGHT },
        data: { ok: false, error: UNCONFIRMED },
      });
      if (c.status === "pausada") {
        // Pausada por el usuario: no se reanuda; se libera la ejecución.
        await this.prisma.campaign.updateMany({
          where: { id: c.id, runKey },
          data: { runKey: null, runHeartbeatAt: null },
        });
        continue;
      }
      // Reserva atómica de la reanudación (un solo proceso la gana).
      const claim = await this.prisma.campaign.updateMany({
        where: { id: c.id, runKey, runHeartbeatAt: c.runHeartbeatAt },
        data: { runHeartbeatAt: now },
      });
      if (claim.count !== 1) continue;
      this.logger.warn(
        `Campaña "${c.name}" (${c.workspaceSlug}) interrumpida: se reanuda la ejecución ${runKey}.`,
      );
      await this.audit.record(
        c.workspaceSlug,
        "system",
        "campaign.resumed",
        `${c.id} run=${runKey}`,
      );
      const payload: CampaignRunPayload = {
        workspaceSlug: c.workspaceSlug,
        campaignId: c.id,
        runKey,
        resume: true,
      };
      await this.jobs.dispatch("campaign.run", c.workspaceSlug, payload);
      resumed += 1;
    }
    return resumed;
  }

  /** «Enviar ahora»: encola la ejecución y devuelve al instante (la petición HTTP no espera minutos). */
  /**
   * Why «Enviar ahora» can't work right now, in words the user can act on
   * (nothing to send, no destination, a channel not connected). Empty when
   * the campaign can go. Without this the send was queued and every message
   * failed quietly into the Historial.
   */
  async problems(workspaceSlug: string, campaignId: string): Promise<string[]> {
    if (!this.prisma.enabled) return [];
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, workspaceSlug },
      include: { targets: { include: { group: true } } },
    });
    if (!campaign) return ["Campaña no encontrada."];
    const out: string[] = [];
    const attachments = ((campaign.attachments as Attachment[]) ?? []).filter((a) => a.url);
    const items = campaignItems(campaign.items);
    if (!campaign.message.trim() && attachments.length === 0 && items.length === 0)
      out.push("La campaña no tiene mensaje, imagen ni productos.");
    const brandGroups = campaign.targets
      .map((t) => t.group)
      .filter((g) => g && g.workspaceSlug === workspaceSlug);
    const own = brandGroups.filter((g) => lineAllowed(campaign, g!));
    if (brandGroups.length > 0 && own.length === 0) {
      out.push("Ninguno de los grupos elegidos es de los números que elegiste para esta campaña.");
    }
    const prices = (campaign.prices as Record<string, string> | null) ?? {};
    const groups = own.filter(
      (g) =>
        groupPostingProblems(g!, {
          hasImage: attachments.length > 0 || itemsHaveImage(items),
          prices,
          usesPrice: usesPriceVar(campaign.message),
          ignoreRules: campaign.ignoreGroupRules,
        }).length === 0,
    );
    if (own.length > 0 && groups.length === 0) {
      const first = own[0]!;
      const why = groupPostingProblems(first, {
        hasImage: attachments.length > 0 || itemsHaveImage(items),
        prices,
        usesPrice: usesPriceVar(campaign.message),
        ignoreRules: campaign.ignoreGroupRules,
      })[0];
      out.push(
        `Ningún grupo elegido acepta esta campaña (por ejemplo «${first.name}»: ${why}). Revisa precios, imagen o los grupos.`,
      );
    }
    const channels = campaign.channels as string[];
    const social = channels.filter((c) => c === "fb" || c === "ig");
    if (own.length === 0 && social.length === 0 && !campaign.postToWaStatus) {
      out.push("Elige al menos un grupo o una red social de destino.");
    }
    const needed = new Set<ProviderId>();
    for (const g of groups) needed.add(g?.channel === "tg" ? "telegram" : "whatsapp");
    if (campaign.postToWaStatus) needed.add("whatsapp");
    if (channels.includes("fb")) needed.add("facebook");
    if (channels.includes("ig")) needed.add("instagram");
    const label: Record<string, string> = {
      whatsapp: "WhatsApp",
      telegram: "Telegram",
      facebook: "Facebook",
      instagram: "Instagram",
    };
    for (const id of needed) {
      let st = await this.providers.status(workspaceSlug, id).catch(() => null);
      // Just woke up (cPanel) and still reconnecting: give it a moment instead of refusing.
      for (let waited = 0; st?.state === "connecting" && waited < CONNECT_WAIT_MS; waited += 1000) {
        await sleep(1000);
        st = await this.providers.status(workspaceSlug, id).catch(() => null);
      }
      if (st?.state !== "connected") {
        out.push(
          `${label[id] ?? id} no está conectado${st?.detail ? ` (${st.detail})` : ""}. Conéctalo en Conexiones.`,
        );
      }
    }
    return out;
  }

  async enqueue(workspaceSlug: string, campaignId: string, onlyGroups?: string[]): Promise<void> {
    // The key is fixed BEFORE dispatch so a job retry continues this same run.
    const payload: CampaignRunPayload = {
      workspaceSlug,
      campaignId,
      runKey: `manual:${randomUUID()}`,
      ...(onlyGroups ? { onlyGroups } : {}),
    };
    await this.jobs.dispatch("campaign.run", workspaceSlug, payload);
  }

  /**
   * Groups whose latest send of this campaign (last 7 days) failed and that are
   * still targets: what «Reintentar fallidos» sends to.
   */
  async failedGroups(workspaceSlug: string, campaignId: string): Promise<string[]> {
    const logs = await this.prisma.sendLog.findMany({
      where: {
        workspaceSlug,
        campaignId,
        groupId: { not: null },
        createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
      orderBy: { createdAt: "desc" },
      select: { groupId: true, ok: true },
    });
    const latest = new Map<string, boolean>();
    for (const l of logs) if (l.groupId && !latest.has(l.groupId)) latest.set(l.groupId, Boolean(l.ok));
    const targets = await this.prisma.campaignTarget.findMany({ where: { campaignId }, select: { groupId: true } });
    const isTarget = new Set(targets.map((t) => t.groupId));
    return [...latest].filter(([g, ok]) => !ok && isTarget.has(g)).map(([g]) => g);
  }

  /** Execute a campaign now: deliver to each target and log every result. */
  async run(
    workspaceSlug: string,
    campaignId: string,
    opts: { runKey?: string; resume?: boolean; attempt?: number; onlyGroups?: string[] } = {},
  ): Promise<CampaignRunOutcome> {
    if (!this.prisma.enabled) throw new Error("Base de datos no configurada.");
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, workspaceSlug },
      include: { targets: { include: { group: true } } },
    });
    if (!campaign) throw new Error("Campaña no encontrada.");
    // «Reintentar fallidos» sends only to the groups that failed last time.
    if (opts.onlyGroups) {
      const only = new Set(opts.onlyGroups);
      campaign.targets = campaign.targets.filter((t) => only.has(t.groupId));
    }

    const runKey = opts.runKey ?? `manual:${randomUUID()}`;
    const manual = runKey.startsWith("manual:");
    const startedAt = new Date();
    const skip = (reason: string): CampaignRunOutcome => {
      this.logger.warn(`Campaña "${campaign.name}": ${reason}`);
      // Groups that were waiting for their hours must not be lost: they wait
      // a couple of minutes more and the next tick tries again.
      if (runKey.startsWith("pending:") && opts.onlyGroups?.length) {
        void this.savePending(campaignId, opts.onlyGroups, new Date(Date.now() + 2 * 60_000)).catch(() => undefined);
      }
      return { status: "skipped", reason };
    };
    // Reanudar = continuar una ejecución que este mismo runKey dejó a medias
    // (reinicio detectado por el barrido, o reintento del job tras un error).
    const resuming =
      campaign.runKey === runKey && (opts.resume === true || (opts.attempt ?? 1) > 1);
    if (opts.resume && !resuming) return skip("la ejecución a reanudar ya terminó; no se repite.");

    if (resuming) {
      const claim = await this.prisma.campaign.updateMany({
        where: { id: campaignId, runKey, runHeartbeatAt: campaign.runHeartbeatAt },
        data: { runHeartbeatAt: startedAt },
      });
      if (claim.count !== 1) return skip("otro proceso ya reanudó esta ejecución; no se duplica.");
    } else {
      // SEGURO 1 — una sola ejecución a la vez por campaña. Cubre el doble clic en
      // «Enviar ahora», el reintento del navegador cuando la petición tarda, y dos
      // procesos del hosting corriendo la misma campaña: solo gana quien logra la
      // reserva atómica sobre lastRunAt/runKey; y nunca se relanza en menos de 90 s.
      if (campaign.lastRunAt && startedAt.getTime() - campaign.lastRunAt.getTime() < RUN_GUARD_MS) {
        return skip(`ya se ejecutó hace <${RUN_GUARD_MS / 1000}s; no se repite.`);
      }
      const heartbeat = campaign.runHeartbeatAt?.getTime() ?? 0;
      if (campaign.runKey && startedAt.getTime() - heartbeat < this.staleRunMs) {
        return skip("ya hay una ejecución en curso; no se duplica.");
      }
      const claim = await this.prisma.campaign.updateMany({
        where: { id: campaignId, lastRunAt: campaign.lastRunAt, runKey: campaign.runKey },
        data: { lastRunAt: startedAt, runKey, runHeartbeatAt: startedAt, progress: 0 },
      });
      if (claim.count !== 1) return skip("ya está en ejecución en otro proceso; no se duplica.");
      // Free trial: one campaign send, then the trial closes (after this run).
      if (this.access && (await this.access.claimTrialSend(workspaceSlug)) === "used") {
        await this.prisma.campaign.update({
          where: { id: campaignId },
          data: { runKey: null, runHeartbeatAt: null, progress: 0 },
        });
        await this.notifications
          .create(workspaceSlug, {
            type: "warning",
            title: `Campaña «${campaign.name}» no enviada`,
            meta: "Tu prueba gratis incluye un solo envío y ya lo usaste. Elige un plan para seguir enviando.",
          })
          .catch(() => undefined);
        return skip("la prueba gratis ya usó su único envío.");
      }
    }

    const attachments = (campaign.attachments as Attachment[]) ?? [];
    const withUrl = attachments.filter((a) => a.url);
    // Image rotation: when enabled and there are several images, this run uses the
    // next one in turn (round-robin) instead of always the first — so a daily
    // campaign varies its creative. The cursor is advanced after the run.
    const rotate = campaign.rotateAttachments && withUrl.length > 1;
    const rotIndex = rotate ? campaign.attachmentRotation % withUrl.length : 0;
    const rotated = withUrl[rotIndex] ?? null;
    const waAttachment = rotated?.url ? (rotated as MediaAttachment) : null;
    // The single image WhatsApp Status uses (the rotated one when rotating).
    const statusMedia = rotate ? (rotated ? [rotated] : []) : withUrl;
    const channels = campaign.channels as string[];
    const results: { ok: boolean }[] = [];
    const prices = (campaign.prices as Record<string, string> | null) ?? {};
    // One extra message per product, each with its own text and image.
    const items = campaignItems(campaign.items);
    // Group messages end with the brand's links and the NV Marketing credit.
    const footer = campaign.addFooter ? campaignFooter(await this.brandLinks(workspaceSlug)) : null;
    // {{dia}}, {{saludo}}, {{hora}} in the brand's zone; {{nombre_marca}}.
    const varOpts = await this.varOptions(workspaceSlug);
    // Groups this campaign must not go to (kept out, rules, missing price or
    // photo), with the reason, for the end-of-run notice.
    const omitted: { name: string; reason: string }[] = [];
    // Sending hours (group's own, else the brand's) and daily limits per group.
    const rules = await this.sendSettings(workspaceSlug);
    const tz = varOpts.timeZone;
    const deferred: { id: string; name: string; wait: number; hours: string }[] = [];
    // Groups closed by their admins right now («solo administradores»): they
    // wait until the group reopens instead of failing.
    const closedWait: { id: string; name: string; wait: number; window: LockWindow | null }[] = [];
    // «@todos»: the campaign asks to mention every member (switch or «@todos» in the text).
    const wantsMentionAll = campaign.mentionAll === true || messageMentionsAll(campaign.message);
    const mentionExtraMs = Math.max(0, Number(process.env.MENTION_ALL_EXTRA_MS ?? 20_000));
    // Groups where «@todos» did not go, with the reason, for the end-of-run notice.
    const mentionSkipped: { name: string; reason: string }[] = [];
    let mentionedGroups = 0;
    /** Live «is it closed for us» for a WhatsApp group (null = unknown: not connected or no answer). */
    const lockNow = async (g: { remoteJid: string | null; channel: string }, fresh = false): Promise<GroupLockState | null> => {
      if (g.channel === "tg" || !g.remoteJid || !this.whatsapp) return null;
      return this.whatsapp.checkGroupLock(workspaceSlug, g.remoteJid, fresh).catch(() => null);
    };
    const waitForReopen = (g: { id: string; name: string }, lock: { lockWindow?: unknown }) => {
      const window = asLockWindow(lock.lockWindow);
      closedWait.push({ id: g.id, name: g.name, wait: minutesUntilLockOpens(wallClock(new Date(), tz).minutes, window), window });
    };
    // Per-campaign batches: N groups, then a pause of M minutes.
    const batchSize = campaign.batchSize && campaign.batchSize > 0 ? campaign.batchSize : 0;
    const pacing = batchSize ? { ...this.pacing, batchSize: 0 } : this.pacing;
    let delivered = 0;
    // Accounts (channel + number) that stopped answering in this run: their
    // remaining groups fail at once instead of waiting a full timeout each.
    const stalled = new Set<string>();
    const NO_ANSWER = /no respondió en \d+ s/;

    // Deliver to every target group via the provider matching its channel:
    // WhatsApp (Baileys/Cloud) or Telegram (bot). Social (fb/ig) is separate.
    // Between sends we wait a randomized, human-like gap (anti-ban) instead of a
    // fixed cadence — with a longer cool-down after each batch.
    let sent = 0;
    let paused = false;
    const total = campaign.targets.length;
    for (const target of campaign.targets) {
      const group = target.group;
      // SEGURO 2 — «Pausar» detiene de verdad: se relee el estado antes de CADA
      // envío y, si la campaña se pausó, se corta aquí (no al terminar la lista).
      const fresh = await this.prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { status: true },
      });
      if (fresh?.status === "pausada") {
        paused = true;
        this.logger.warn(`Campaña "${campaign.name}" pausada por el usuario: envío detenido.`);
        break;
      }
      // Defense-in-depth: never send to a group that isn't this workspace's own
      // (e.g. a stale target left after switching accounts). Targeting is already
      // validated on write, but this guarantees the historial never shows sends
      // to groups that don't belong to this workspace's WhatsApp/Telegram.
      if (!group || group.workspaceSlug !== workspaceSlug) continue;
      // Only the numbers/accounts chosen for this campaign send.
      if (!lineAllowed(campaign, group)) {
        omitted.push({ name: group.name, reason: "es de un número que no elegiste para esta campaña" });
        sent += 1;
        continue;
      }
      const blocked = groupPostingProblems(group, {
        hasImage: !!waAttachment || itemsHaveImage(items),
        prices,
        usesPrice: usesPriceVar(campaign.message),
        ignoreRules: campaign.ignoreGroupRules,
      });
      if (blocked.length > 0) {
        omitted.push({ name: group.name, reason: blocked[0]! });
        sent += 1;
        continue;
      }
      // Outside the allowed hours: the group waits (it gets it when its time comes).
      // «Ignorar reglas de los grupos»: no group/brand hours and no daily limit.
      const ignoreRules = campaign.ignoreGroupRules === true;
      const hours = ignoreRules ? null : effectiveHours(group, rules);
      const nowMin = wallClock(new Date(), tz).minutes;
      if (!inSendWindow(nowMin, hours)) {
        deferred.push({ id: group.id, name: group.name, wait: minutesUntilOpen(nowMin, hours), hours: sendHoursLabel(hours) });
        sent += 1;
        continue;
      }
      // Most campaign messages a group may get per day (brand's day).
      const maxPerDay = ignoreRules ? null : (group.maxPerDay ?? rules.groupMaxPerDay ?? null);
      if (maxPerDay && maxPerDay > 0) {
        const today = await this.prisma.sendLog.count({
          where: {
            workspaceSlug,
            groupId: group.id,
            ok: true,
            campaignId: { not: null },
            createdAt: { gte: zonedMidnight(wallClock(new Date(), tz).day, tz) },
            // Rows without a runKey (older sends) count too.
            OR: [{ runKey: null }, { runKey: { not: runKey } }],
          },
        });
        if (today >= maxPerDay) {
          omitted.push({
            name: group.name,
            reason: `ya recibió ${today} ${today === 1 ? "mensaje" : "mensajes"} hoy (máximo ${maxPerDay} por día)`,
          });
          sent += 1;
          continue;
        }
      }
      // Closed by its admins right now? Ask WhatsApp just before sending. A group
      // that opens at times waits for it; one closed for good is left out.
      const live = await lockNow(group);
      const lock = { ...group, ...(live ?? {}) };
      if (lockedForUs(lock)) {
        if (isTimedLock(lock)) waitForReopen(group, lock);
        else omitted.push({ name: group.name, reason: "Solo los administradores pueden escribir." });
        sent += 1;
        continue;
      }
      // Latido: demuestra que esta ejecución sigue viva y publica el progreso.
      // Si otro proceso tomó la ejecución (count=0), esta se detiene: nunca dos
      // bucles de envío sobre la misma campaña.
      const alive = await this.prisma.campaign.updateMany({
        where: { id: campaignId, runKey },
        data: {
          runHeartbeatAt: new Date(),
          progress: Math.floor((sent / Math.max(1, total)) * 100),
        },
      });
      if (alive.count !== 1) {
        this.logger.warn(
          `Campaña "${campaign.name}": otra ejecución tomó el relevo; este proceso se detiene.`,
        );
        return { status: "skipped", reason: "otra ejecución tomó el relevo." };
      }
      // ANTI-SPAM (solo «Enviar ahora»): si este chat YA recibió este mensaje con
      // éxito en las últimas 20 h, un envío manual no lo repite. Las franjas
      // programadas no usan esta ventana: cada franja tiene su propia clave, así
      // las campañas «varias veces al día» envían en TODAS sus horas.
      if (manual) {
        const dup = await this.prisma.sendLog.findFirst({
          where: {
            workspaceSlug,
            campaignId: campaign.id,
            groupId: group.id,
            ok: true,
            createdAt: { gte: new Date(Date.now() - 20 * 60 * 60 * 1000) },
          },
          select: { id: true },
        });
        if (dup) {
          sent += 1;
          continue; // ya enviado a este chat; no duplicar
        }
      }
      // Group.channel defaults to "wa"; only Telegram routes elsewhere.
      const ch = group.channel === "tg" ? "tg" : "wa";
      const provider = ch === "tg" ? "telegram" : "whatsapp";
      const vars = {
        ...builtinVars(group.name, varOpts),
        precio: priceForGroup(group, prices),
        ...(await this.groupVars(group.id)),
      };
      // «@todos» only where the group allows it, once a day; elsewhere the token is dropped.
      const mention =
        ch === "wa" && !!group.remoteJid && !!this.whatsapp
          ? mentionAllApplies(group, wantsMentionAll, wallClock(new Date(), tz).day, (d) => wallClock(d, tz).day)
          : { apply: false, reason: wantsMentionAll ? "@todos solo funciona en grupos de WhatsApp" : null };
      if (wantsMentionAll && !mention.apply && mention.reason) mentionSkipped.push({ name: group.name, reason: mention.reason });
      let mentionedHere = false;
      const renderedRaw = renderTemplate(campaign.message, vars);
      const rendered = mention.apply ? renderedRaw : withoutMentionToken(renderedRaw);
      const hasMain = rendered.trim().length > 0 || !!waAttachment;
      // The footer goes once, on the last message the group gets.
      const mainText = footer && items.length === 0 ? withFooter(rendered, footer) : rendered;
      const itemTexts = items.map((it, i) => {
        const t = withoutMentionToken(renderTemplate(it.text, {
          ...vars,
          precio: priceForGroup(group, it.prices && Object.keys(it.prices).length ? it.prices : prices),
        }));
        return footer && i === items.length - 1 ? withFooter(t, footer) : t;
      });
      const text = hasMain ? mainText : (itemTexts[0] ?? mainText);
      const to = group.remoteJid ?? group.id;
      // SEGURO 3 — reserva del chat ANTES de enviar: la fila «en curso» es única
      // por (campaña, chat, ejecución) en la base de datos. Si ya existe (otro
      // proceso, un reintento o la reanudación tras un reinicio), este chat ya fue
      // atendido en esta ejecución y NO se reenvía. La marca pasa a ser el resultado.
      let marker: { id: string };
      try {
        marker = await this.prisma.sendLog.create({
          data: {
            workspaceSlug,
            campaignId: campaign.id,
            campaignName: campaign.name,
            groupId: group.id,
            groupName: group.name,
            target: ch,
            format: campaign.socialFormat ?? null,
            preview: (items.length ? `${text.slice(0, 100)} (+${items.length} productos)` : text).slice(0, 140),
            ok: false,
            error: IN_FLIGHT,
            runKey,
          },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        sent += 1;
        continue; // ya reclamado en esta ejecución; no duplicar
      }
      const finish = async (ok: boolean, error: string | null, postId?: string) => {
        await this.prisma.sendLog.update({
          where: { id: marker.id },
          data: { ok, error, postId: postId ?? null },
        });
        return { ok };
      };
      const lineKey = ch === "tg" ? `tg:${group.tgLine ?? 1}` : `wa:${group.waLine ?? 1}`;
      /** One message (text, or image with caption) to this group. */
      const deliver = async (body: string, attachment: MediaAttachment | null, withMention = false) => {
        let note: string | null = null;
        // Anti-ban across campaigns: one message at a time per number/account.
        const wait = reserveAccountTurn(`${workspaceSlug}:${lineKey}`, this.pacing.minMs);
        if (wait > 0) await sleep(wait);
        const label = provider === "telegram" ? "Telegram" : "WhatsApp";
        if (withMention && this.whatsapp && group.remoteJid) {
          try {
            const r = await sendWithLimit(
              this.whatsapp.sendMentioningAll(workspaceSlug, group.remoteJid, body, attachment, MENTION_ALL_MAX_MEMBERS),
              label,
            );
            await this.prisma.group.update({ where: { id: group.id }, data: { mentionAllAt: new Date() } }).catch(() => undefined);
            mentionedGroups += 1;
            mentionedHere = true;
            return { id: r.id, note: `@todos: se mencionó a ${r.mentioned} ${r.mentioned === 1 ? "miembro" : "miembros"}` };
          } catch (err) {
            // Closed right now: the normal path decides (it waits for the group).
            const closed = await lockNow(group, true);
            if (closed && lockedForUs(closed)) throw err;
            // Anything else: @todos is switched off in this group and the
            // message goes without it, so the campaign still reaches the group.
            const why = (err as Error).message;
            await this.prisma.group.update({ where: { id: group.id }, data: { mentionAll: false } }).catch(() => undefined);
            mentionSkipped.push({ name: group.name, reason: `@todos falló y se desactivó en este grupo (${why})` });
            note = `@todos no salió y se desactivó en este grupo: ${why}. Se envió sin mencionar.`;
            body = withoutMentionToken(body);
          }
        }
        const res = await this.withRetry(async () => {
          if (!attachment)
            return sendWithLimit(this.providers.sendMessage(workspaceSlug, provider, { to, body }), label);
          try {
            return await sendWithLimit(
              this.providers.sendMedia(workspaceSlug, provider, { to, body, attachment }),
              label,
            );
          } catch (err) {
            // Only the MEDIA failed (download / file rejected): deliver the text
            // anyway and leave the reason in the Historial, instead of silently
            // dropping the whole message or the image without a trace.
            if (!(err as { mediaFailed?: boolean })?.mediaFailed) throw err;
            note = `Imagen NO enviada, se envió solo el texto: ${(err as Error).message}`;
            this.logger.warn(`[${workspaceSlug}] ${group.name}: ${note}`);
            return sendWithLimit(this.providers.sendMessage(workspaceSlug, provider, { to, body }), label);
          }
        });
        return { id: res.id, note };
      };
      if (stalled.has(lineKey)) {
        const who = ch === "tg" ? "La cuenta de Telegram" : "El número de WhatsApp";
        results.push(
          await finish(false, `${who} no respondió en este envío; se saltó este grupo. Pulsa Reconectar en Conexiones.`),
        );
        sent += 1;
        continue;
      }
      /**
       * A send WhatsApp refused may be a group its admins just closed: ask again
       * (no cache). If so, nothing went out — drop the in-flight mark (so the
       * retry can claim the group) and wait for the group to reopen.
       */
      const refusedAsClosed = async (): Promise<boolean> => {
        const now = await lockNow(group, true);
        if (!now || !lockedForUs(now)) return false;
        await this.prisma.sendLog.delete({ where: { id: marker.id } }).catch(() => undefined);
        if (isTimedLock(now)) waitForReopen(group, now);
        else omitted.push({ name: group.name, reason: "Solo los administradores pueden escribir." });
        return true;
      };
      const notes: string[] = [];
      let firstId: string | undefined;
      let failed: string | null = null;
      try {
        if (hasMain) {
          const r = await deliver(mainText, waAttachment, mention.apply);
          firstId = r.id;
          if (r.note) notes.push(r.note);
        }
        for (let i = 0; i < items.length; i++) {
          // A short, human-like gap between the products of the same group.
          if (hasMain || i > 0) await sleep(itemGapMs());
          const it = items[i]!;
          const img = (it.attachments ?? []).find((a) => a.url);
          try {
            const r = await deliver(itemTexts[i]!, img ? (img as MediaAttachment) : null);
            firstId ??= r.id;
            if (r.note) notes.push(`${it.name}: ${r.note}`);
          } catch (err) {
            failed = `${it.name}: ${(err as Error).message}`;
            break; // the account is likely in trouble: don't keep hammering this group
          }
        }
        if (failed && NO_ANSWER.test(failed)) stalled.add(lineKey);
        if (failed && firstId === undefined && (await refusedAsClosed())) {
          sent += 1;
          continue;
        }
        if (failed && firstId === undefined) results.push(await finish(false, failed));
        else if (failed) results.push(await finish(false, [failed, ...notes].join(" · "), firstId));
        else results.push(await finish(true, notes.length ? notes.join(" · ") : null, firstId));
      } catch (err) {
        if (NO_ANSWER.test((err as Error).message)) stalled.add(lineKey);
        if (firstId === undefined && (await refusedAsClosed())) {
          sent += 1;
          continue;
        }
        results.push(await finish(false, (err as Error).message));
      }
      sent += 1;
      delivered += 1;
      // No trailing wait after the final target.
      if (sent < total) {
        if (batchSize && delivered % batchSize === 0) {
          const wait = Math.max(1, campaign.batchPauseMin ?? 10) * this.batchMinuteMs;
          this.logger.log(`Campaña "${campaign.name}": lote de ${batchSize} enviado; pausa de ${campaign.batchPauseMin ?? 10} min.`);
          const r = await this.batchPause(campaignId, runKey, wait);
          if (r === "paused") {
            paused = true;
            break;
          }
          if (r === "lost") return { status: "skipped", reason: "otra ejecución tomó el relevo." };
        } else await sleep(pacingDelay(sent, pacing) + (mentionedHere ? mentionExtraMs : 0));
      }
    }

    // Groups outside their hours wait for the earliest opening.
    if (deferred.length > 0) {
      const wait = Math.min(...deferred.map((d) => d.wait));
      const at = new Date(Math.floor(Date.now() / 60_000) * 60_000 + wait * 60_000);
      await this.savePending(campaignId, deferred.map((d) => d.id), at);
      const hhmm = new Intl.DateTimeFormat("es", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
      const names = deferred.slice(0, 3).map((d) => `«${d.name}»`).join(", ");
      await this.notifications
        .create(workspaceSlug, {
          type: "info",
          title: `Campaña «${campaign.name}»: ${deferred.length} ${deferred.length === 1 ? "grupo espera" : "grupos esperan"} su horario`,
          meta: `Se ${deferred.length === 1 ? "envía" : "envían"} a partir de las ${hhmm} (horario permitido: ${deferred[0]!.hours}). ${names}${deferred.length > 3 ? ` y ${deferred.length - 3} más` : ""}.`,
        })
        .catch(() => undefined);
    }

    // «@todos»: where it went and where it did not (and why).
    if (wantsMentionAll && (mentionedGroups > 0 || mentionSkipped.length > 0)) {
      const skipped = mentionSkipped.slice(0, 3).map((m) => `«${m.name}»: ${m.reason}`).join("; ");
      await this.notifications
        .create(workspaceSlug, {
          type: mentionSkipped.some((m) => m.reason.includes("falló")) ? "warning" : "info",
          title: `Campaña «${campaign.name}»: @todos en ${mentionedGroups} ${mentionedGroups === 1 ? "grupo" : "grupos"}`,
          meta: mentionSkipped.length
            ? `Sin @todos en ${mentionSkipped.length} ${mentionSkipped.length === 1 ? "grupo" : "grupos"} (el mensaje salió igual). ${skipped}${mentionSkipped.length > 3 ? ` y ${mentionSkipped.length - 3} más` : ""}.`
            : "Se mencionó a todos los miembros en cada grupo que lo tiene activado.",
        })
        .catch(() => undefined);
    }

    // Groups closed by their admins: tried again when they usually reopen.
    if (closedWait.length > 0) {
      const wait = Math.min(...closedWait.map((d) => d.wait));
      const at = new Date(Math.floor(Date.now() / 60_000) * 60_000 + wait * 60_000);
      await this.savePending(campaignId, closedWait.map((d) => d.id), at);
      const hhmm = new Intl.DateTimeFormat("es", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
      const names = closedWait.slice(0, 3).map((d) => `«${d.name}»`).join(", ");
      const known = closedWait.find((d) => d.window)?.window;
      await this.notifications
        .create(workspaceSlug, {
          type: "info",
          title: `Campaña «${campaign.name}»: ${closedWait.length} ${closedWait.length === 1 ? "grupo está cerrado" : "grupos están cerrados"} por sus administradores`,
          meta: `Solo los administradores pueden escribir ahora. Se vuelve a intentar a las ${hhmm}. ${names}${closedWait.length > 3 ? ` y ${closedWait.length - 3} más` : ""}.${known ? ` ${lockWindowLabel(known)}.` : ""}`,
        })
        .catch(() => undefined);
    }

    if (paused) {
      // Se libera la ejecución; al «Reanudar», una campaña "once" vuelve con la
      // misma clave y solo envía a los chats que faltaban.
      await this.prisma.campaign.updateMany({
        where: { id: campaignId, runKey },
        data: { runKey: null, runHeartbeatAt: null },
      });
      await this.audit.record(workspaceSlug, "system", "campaign.paused", campaignId);
      await this.closeTrialAfterSend(workspaceSlug);
      return { status: "paused" }; // nada de redes ni Estado, y no se marca completada
    }

    if (!opts.onlyGroups) await this.publishSocial(workspaceSlug, campaign, channels, attachments, results, runKey);
    if (campaign.postToWaStatus && !opts.onlyGroups) {
      await this.publishWaStatus(workspaceSlug, campaign, statusMedia, results, runKey);
    }

    const recurring = campaign.scheduleType === "daily" || campaign.scheduleType === "weekly";
    // El resultado se calcula sobre TODA la ejecución (incluida la parte anterior
    // a un reinicio), no solo sobre lo enviado por este proceso.
    const [okCount, failedCount] = await Promise.all([
      this.prisma.sendLog.count({ where: { campaignId, runKey, ok: true } }),
      this.prisma.sendLog.count({ where: { campaignId, runKey, ok: false } }),
    ]);
    const allOk = okCount > 0 && failedCount === 0;
    await this.prisma.campaign.update({
      where: { id: campaignId },
      data: {
        // ANTI-SPAM: una campaña de una sola vez ("once") queda COMPLETADA tras
        // correr, aunque algún envío falle. Antes, si algún destino fallaba (p.ej.
        // "rate-overlimit"), se quedaba "programada" y se REENVIABA en cada tick,
        // mandando el mensaje varias veces al mismo chat (riesgo de ban).
        status: recurring ? "activa" : "completada",
        progress: 100,
        lastRunAt: new Date(),
        lastRunDay: todayKey(),
        runKey: null,
        runHeartbeatAt: null,
        // Advance the rotation cursor so the next run picks the following image.
        ...(rotate ? { attachmentRotation: campaign.attachmentRotation + 1 } : {}),
      },
    });
    await this.audit.record(workspaceSlug, "system", "campaign.run", campaignId);
    await this.noticeResult(workspaceSlug, campaign.name, runKey, okCount, failedCount, omitted);
    this.events.emit("campaign.completed", {
      workspaceSlug,
      campaignId,
      campaignName: campaign.name,
      ok: allOk,
    });
    await this.closeTrialAfterSend(workspaceSlug);
    return { status: "completed", ok: allOk, sent: okCount, failed: failedCount };
  }

  /** After the trial's one send, the trial ends and the panel asks to pay. */
  private async closeTrialAfterSend(workspaceSlug: string): Promise<void> {
    if (!this.access || !(await this.access.trialSendTaken(workspaceSlug))) return;
    await this.access.endTrial(workspaceSlug);
    await this.notifications
      .create(workspaceSlug, {
        type: "info",
        title: "Tu envío de prueba salió",
        meta: "La prueba gratis incluía un envío de campaña. Elige un plan para seguir usando NV Marketing.",
      })
      .catch(() => undefined);
  }

  /**
   * Tell the team how the run went (in-app only): how many went out and, when
   * some failed, the first reason — so a broken session is seen at once
   * instead of only in the Historial. A failed notice never fails the run.
   */
  private async noticeResult(
    workspaceSlug: string,
    name: string,
    runKey: string,
    ok: number,
    failed: number,
    omitted: { name: string; reason: string }[] = [],
  ): Promise<void> {
    const total = ok + failed;
    const skippedNote = summarizeSkips(omitted);
    if (total === 0) {
      if (omitted.length === 0) return;
      await this.notifications
        .create(workspaceSlug, {
          type: "warning",
          title: `Campaña «${name}»: no se envió a ningún grupo`,
          meta: skippedNote,
        })
        .catch(() => undefined);
      return;
    }
    try {
      let reason = "";
      if (failed > 0) {
        const first = await this.prisma.sendLog.findFirst({
          where: { workspaceSlug, runKey, ok: false },
          select: { error: true, groupName: true },
          orderBy: { createdAt: "asc" },
        });
        // Plain words here; the raw error stays in the Historial.
        const f = explainError(first?.error);
        reason = ` ${first?.groupName ? `En «${first.groupName}»: ` : ""}${f.title} ${f.hint}`;
      }
      // Every place it went out, so the team sees each success.
      // A failed lookup must not cost the notice itself.
      let okRows: { groupName: string | null; target: string | null }[] = [];
      if (ok) {
        try {
          okRows = await this.prisma.sendLog.findMany({
            where: { workspaceSlug, runKey, ok: true },
            select: { groupName: true, target: true },
            orderBy: { createdAt: "asc" },
          });
        } catch {
          okRows = [];
        }
      }
      const okNames = okRows.map((r) => r.groupName ?? TARGET_LABEL[r.target ?? ""] ?? r.target ?? "—");
      const shown = okNames.slice(0, MAX_SUCCESS_NAMES);
      const successNote = okNames.length
        ? ` Salió en: ${shown.join(", ")}${okNames.length > shown.length ? ` y ${okNames.length - shown.length} más` : ""}.`
        : "";
      await this.notifications.create(workspaceSlug, {
        type: failed === 0 ? "success" : ok === 0 ? "error" : "warning",
        title:
          failed === 0
            ? `Campaña «${name}» enviada: ${ok} de ${total} con éxito`
            : `Campaña «${name}»: ${ok} de ${total} enviados`,
        meta: `${failed > 0 ? `${failed} no salieron.` : `Todos salieron bien.`}${successNote}${reason}${skippedNote ? ` ${skippedNote}` : ""}`,
      });
    } catch (err) {
      this.logger.warn(`No se pudo avisar del resultado de la campaña: ${(err as Error).message}`);
    }
  }

  /**
   * True when this run already logged a publish to `target` (FB/IG/Estado) —
   * a resumed run must not publish the same post twice.
   */
  private async alreadyPublished(
    campaignId: string,
    runKey: string,
    target: string,
  ): Promise<boolean> {
    const row = await this.prisma.sendLog.findFirst({
      where: { campaignId, runKey, target },
      select: { id: true },
    });
    return Boolean(row);
  }

  /** Publish the campaign to Facebook/Instagram via the ProviderManager. */
  private async publishSocial(
    workspaceSlug: string,
    campaign: PCampaign,
    channels: string[],
    attachments: Attachment[],
    results: { ok: boolean }[],
    runKey: string,
  ): Promise<void> {
    const targets = (["facebook", "instagram"] as const).filter((t) =>
      channels.includes(t === "facebook" ? "fb" : "ig"),
    );
    if (!targets.length) return;
    const text = renderTemplate(campaign.message, builtinVars("", await this.varOptions(workspaceSlug)));
    for (const target of targets) {
      if (await this.alreadyPublished(campaign.id, runKey, target)) continue;
      const r = await this.publishWithRetry(workspaceSlug, target, {
        message: text,
        attachments: attachments.filter((a) => a.url) as MediaAttachment[],
        format: campaign.socialFormat ?? null,
      });
      await this.prisma.sendLog.create({
        data: {
          workspaceSlug,
          campaignId: campaign.id,
          campaignName: campaign.name,
          groupName: target === "facebook" ? "Facebook" : "Instagram",
          target,
          postId: r.id ?? null,
          format: r.format ?? campaign.socialFormat ?? null,
          preview: text.slice(0, 140),
          ok: r.ok,
          error: r.error ?? null,
          runKey,
        },
      });
      // A published post is filed under the campaign, so it shows in
      // Publicaciones and the calendar next to the group sends.
      if (r.ok) {
        try {
          await this.prisma.post.create({
            data: {
              workspaceSlug,
              campaignId: campaign.id,
              channel: target === "facebook" ? "fb" : "ig",
              title: campaign.name,
              copy: text,
              attachments: attachments.filter((a) => a.url) as unknown as Prisma.InputJsonValue,
              status: "sent",
              scheduledAt: new Date(),
            },
          });
        } catch (err) {
          this.logger.warn(
            `No se pudo guardar la publicación en la campaña: ${(err as Error).message}`,
          );
        }
      }
      results.push({ ok: r.ok });
    }
  }

  /**
   * Publish the campaign to the workspace's WhatsApp Status (Estados) via the
   * ProviderManager (Baileys adapter's publish). Retries on a `retriable`
   * failure (dropped socket / rate-limit) and logs the outcome to the Historial.
   */
  private async publishWaStatus(
    workspaceSlug: string,
    campaign: PCampaign,
    media: Attachment[],
    results: { ok: boolean }[],
    runKey: string,
  ): Promise<void> {
    if (await this.alreadyPublished(campaign.id, runKey, "wa_status")) return;
    const text = renderTemplate(campaign.message, builtinVars("", await this.varOptions(workspaceSlug)));
    const input: PublishInput = {
      message: text,
      attachments: media.filter((a) => a.url) as MediaAttachment[],
      format: "status",
    };
    let r = await this.providers.publish(workspaceSlug, "whatsapp", input);
    for (let attempt = 1; attempt < this.maxAttempts && !r.ok && r.retriable; attempt++) {
      await sleep(this.retryBaseMs * 2 ** (attempt - 1));
      r = await this.providers.publish(workspaceSlug, "whatsapp", input);
    }
    await this.prisma.sendLog.create({
      data: {
        workspaceSlug,
        campaignId: campaign.id,
        campaignName: campaign.name,
        groupName: "Estado de WhatsApp",
        target: "wa_status",
        postId: r.id ?? null,
        format: "status",
        preview: text.slice(0, 140),
        ok: r.ok,
        error: r.error ?? null,
        runKey,
      },
    });
    results.push({ ok: r.ok });
  }

  /** The brand's social links and website for the message footer. */
  private async brandLinks(
    workspaceSlug: string,
  ): Promise<{ socialLinks: SocialLink[]; website: string | null }> {
    const row = await this.prisma.workspaceSettings
      ?.findUnique({ where: { workspaceSlug }, select: { socialLinks: true, website: true } })
      .catch(() => null);
    return {
      socialLinks: (row?.socialLinks as SocialLink[] | null) ?? [],
      website: row?.website ?? null,
    };
  }

  private async varOptions(workspaceSlug: string): Promise<{ timeZone: string; brandName?: string }> {
    const [zones, ws] = await Promise.all([
      this.timeZones([workspaceSlug]).catch(() => new Map<string, string>()),
      this.prisma.workspace?.findUnique({ where: { slug: workspaceSlug }, select: { name: true } }).catch(() => null),
    ]);
    return { timeZone: zones.get(workspaceSlug) ?? "America/Caracas", brandName: ws?.name };
  }

  private async groupVars(groupId: string): Promise<Record<string, string>> {
    const rows = await this.prisma.groupVariable.findMany({ where: { groupId } });
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }
}
