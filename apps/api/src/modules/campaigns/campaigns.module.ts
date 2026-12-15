import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import { WorkspaceAccessService } from "../../common/access/workspace-access.service";
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import {
  CAMPAIGN_STATUSES,
  CHANNEL_IDS,
  PRICE_CURRENCIES,
  isValidPrice,
  summarizeRuns,
  type Campaign,
  type CampaignAttachment,
  type CampaignImportResult,
  type CampaignStatus,
  type ChannelId,
  type DayActivity,
} from "@nv/domain";
import { Prisma } from "@prisma/client";
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";

import { MediaAttachmentDto } from "../../common/dto/media-attachment.dto";
import { DAY_RE, assertReadyToSchedule, checkDateRange } from "./date-range";
import { checkSendWindow } from "./send-window";

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
import { campaignItems, cleanItems } from "./campaign-items";
import { parseCsv, toCsv } from "../../common/csv";
import { ListResultDto } from "../../common/dto/list-result.dto";
import { WorkspaceId } from "../../common/tenant/workspace.decorator";
import { WorkspaceGuard } from "../../common/tenant/workspace.guard";
import { AuditLogger } from "../../common/audit-logger.service";
import { PlanService } from "../../common/plan/plan.service";
import { PrismaService } from "../../prisma/prisma.service";
import { mapCampaign } from "../../prisma/mappers";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { Roles } from "../../auth/decorators/roles.decorator";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../../auth/auth.types";
import { WhatsappModule } from "../whatsapp/whatsapp.module";
import { ProvidersModule } from "../../providers/providers.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { CampaignRunner } from "./campaign-runner.service";
import { LIST_CAP } from "../../common/query-limits";

export class CreateCampaignDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional({ enum: CAMPAIGN_STATUSES })
  @IsOptional()
  @IsIn(CAMPAIGN_STATUSES)
  status?: CampaignStatus;

  @ApiPropertyOptional({ enum: CHANNEL_IDS, isArray: true })
  @IsOptional()
  @IsArray()
  @IsIn(CHANNEL_IDS, { each: true })
  channels?: ChannelId[];

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number;

  @ApiPropertyOptional({ description: "ISO date" })
  @IsOptional()
  @IsDateString()
  nextRunAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accent?: string;

  @ApiPropertyOptional({ description: "Cuerpo del mensaje (admite {{variables}})." })
  @IsOptional()
  @IsString()
  message?: string;

  @ApiPropertyOptional({ enum: ["once", "daily", "weekly"] })
  @IsOptional()
  @IsIn(["once", "daily", "weekly"])
  scheduleType?: "once" | "daily" | "weekly";

  @ApiPropertyOptional({ description: "once → ISO; daily/weekly → HH:MM" })
  @IsOptional()
  @IsString()
  scheduleAt?: string;

  @ApiPropertyOptional({ isArray: true, type: Number })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  scheduleDays?: number[];

  @ApiPropertyOptional({
    isArray: true,
    type: String,
    description: "daily/weekly → varias horas HH:MM",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  scheduleTimes?: string[];

  @ApiPropertyOptional({ description: "daily/weekly → desde (YYYY-MM-DD); null lo quita" })
  @IsOptional()
  @Matches(DAY_RE, { message: "startDate debe ser AAAA-MM-DD" })
  startDate?: string | null;

  @ApiPropertyOptional({ description: "daily/weekly → hasta (YYYY-MM-DD, inclusive); null lo quita" })
  @IsOptional()
  @Matches(DAY_RE, { message: "endDate debe ser AAAA-MM-DD" })
  endDate?: string | null;

  @ApiPropertyOptional({ isArray: true, type: MediaAttachmentDto })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MediaAttachmentDto)
  attachments?: CampaignAttachment[];

  @ApiPropertyOptional({ enum: ["feed", "reel", "story", "carousel"] })
  @IsOptional()
  @IsIn(["feed", "reel", "story", "carousel"])
  socialFormat?: string;

  @ApiPropertyOptional({ description: "Publicar también en el Estado de WhatsApp" })
  @IsOptional()
  @IsBoolean()
  postToWaStatus?: boolean;

  @ApiPropertyOptional({ description: "Rotar las imágenes adjuntas en cada envío" })
  @IsOptional()
  @IsBoolean()
  rotateAttachments?: boolean;

  @ApiPropertyOptional({ isArray: true, type: String, description: "Ids de grupos objetivo" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  targetGroups?: string[];

  @ApiPropertyOptional({ description: "Precio por moneda para {{precio}}: { VES: \"350\" }" })
  @IsOptional()
  @IsObject()
  prices?: Record<string, string>;

  @ApiPropertyOptional({ description: "Añadir redes, web y crédito de NV Marketing" })
  @IsOptional()
  @IsBoolean()
  addFooter?: boolean;

  @ApiPropertyOptional({ description: "@todos: mencionar a todos los miembros en los grupos que lo permiten" })
  @IsOptional()
  @IsBoolean()
  mentionAll?: boolean;

  @ApiPropertyOptional({ description: "Ignorar las reglas, horarios y límite diario de los grupos" })
  @IsOptional()
  @IsBoolean()
  ignoreGroupRules?: boolean;

  @ApiPropertyOptional({ description: "Categoría para ordenar las campañas («Halloween»)" })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  category?: string | null;

  @ApiPropertyOptional({ isArray: true, type: Number, description: "Números de WhatsApp que envían (vacío = todos)" })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(5, { each: true })
  waLines?: number[];

  @ApiPropertyOptional({ isArray: true, type: Number, description: "Cuentas de Telegram que envían (vacío = todas)" })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(5, { each: true })
  tgLines?: number[];

  @ApiPropertyOptional({ description: "Productos: un mensaje por producto con su texto e imagen" })
  @IsOptional()
  @IsArray()
  items?: unknown[];

  @ApiPropertyOptional({ description: "Envío por lotes: grupos por lote (null = ritmo normal)" })
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(1) @Max(500) batchSize?: number | null;

  @ApiPropertyOptional({ description: "Minutos de pausa entre lotes" })
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(1) @Max(240) batchPauseMin?: number | null;

  @ApiPropertyOptional({ description: "Horario recomendado: inicio «HH:MM» de la franja de 3 horas (null = sin franja)" })
  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(HHMM_RE, { message: "sendWindow debe ser HH:MM" }) sendWindow?: string | null;
}

export class ImportCampaignsDto {
  @IsString() @MaxLength(5_000_000) csv!: string;
}

export class UpdateCampaignDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsIn(CAMPAIGN_STATUSES) status?: CampaignStatus;
  @IsOptional() @IsArray() @IsIn(CHANNEL_IDS, { each: true }) channels?: ChannelId[];
  @IsOptional() @IsInt() @Min(0) @Max(100) progress?: number;
  @IsOptional() @IsDateString() nextRunAt?: string;
  @IsOptional() @IsString() accent?: string;
  @IsOptional() @IsString() message?: string;
  @IsOptional() @IsIn(["once", "daily", "weekly"]) scheduleType?: "once" | "daily" | "weekly";
  @IsOptional() @IsString() scheduleAt?: string;
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  scheduleDays?: number[];
  @IsOptional() @IsArray() @IsString({ each: true }) scheduleTimes?: string[];
  @IsOptional() @Matches(DAY_RE, { message: "startDate debe ser AAAA-MM-DD" }) startDate?: string | null;
  @IsOptional() @Matches(DAY_RE, { message: "endDate debe ser AAAA-MM-DD" }) endDate?: string | null;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MediaAttachmentDto)
  attachments?: CampaignAttachment[];
  @IsOptional() @IsIn(["feed", "reel", "story", "carousel"]) socialFormat?: string;
  @IsOptional() @IsBoolean() postToWaStatus?: boolean;
  @IsOptional() @IsBoolean() rotateAttachments?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) targetGroups?: string[];
  @IsOptional() @IsObject() prices?: Record<string, string>;
  @IsOptional() @IsBoolean() addFooter?: boolean;
  @IsOptional() @IsBoolean() mentionAll?: boolean;
  @IsOptional() @IsBoolean() ignoreGroupRules?: boolean;
  @IsOptional() @IsString() @MaxLength(40) category?: string | null;
  @IsOptional() @IsArray() @IsInt({ each: true }) @Min(1, { each: true }) @Max(5, { each: true }) waLines?: number[];
  @IsOptional() @IsArray() @IsInt({ each: true }) @Min(1, { each: true }) @Max(5, { each: true }) tgLines?: number[];
  @IsOptional() @IsArray() items?: unknown[];
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(1) @Max(500) batchSize?: number | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(1) @Max(240) batchPauseMin?: number | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(HHMM_RE, { message: "sendWindow debe ser HH:MM" }) sendWindow?: string | null;
}

/** Line numbers 1–5, unique and sorted; undefined stays undefined (no change). */
export function cleanLines(raw: number[] | undefined): number[] | undefined {
  if (!raw) return undefined;
  return [...new Set(raw.filter((n) => Number.isInteger(n) && n >= 1 && n <= 5))].sort((a, b) => a - b);
}

/** Known currencies only, trimmed, without empty amounts. */
export function cleanPrices(raw: Record<string, unknown> | undefined): Record<string, string> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const amount = typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, 40) : "";
    if (!PRICE_CURRENCIES.includes(k) || !amount) continue;
    if (!isValidPrice(amount)) {
      throw new BadRequestException(
        `El precio en ${k} («${amount}») no es válido: escribe solo un número mayor o igual a 0, por ejemplo 6.50.`,
      );
    }
    out[k] = amount;
  }
  return out;
}

const WITH_COUNT = {
  include: { _count: { select: { posts: true } }, targets: { select: { groupId: true } } },
} as const;

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogger,
    private readonly plans: PlanService,
  ) {}

  private db() {
    if (!this.prisma.enabled)
      throw new ServiceUnavailableException("Base de datos no configurada.");
    return this.prisma;
  }

  async list(workspaceId: string): Promise<ListResultDto<Campaign>> {
    if (!this.prisma.enabled) return ListResultDto.empty<Campaign>();
    const where = { workspaceSlug: workspaceId };
    const [rows, total] = await Promise.all([
      this.prisma.campaign.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: LIST_CAP,
        ...WITH_COUNT,
      }),
      this.prisma.campaign.count({ where }),
    ]);
    return new ListResultDto(rows.map(mapCampaign), total);
  }

  async get(workspaceId: string, id: string): Promise<Campaign | null> {
    if (!this.prisma.enabled) return null;
    const row = await this.prisma.campaign.findFirst({
      where: { id, workspaceSlug: workspaceId },
      ...WITH_COUNT,
    });
    return row ? mapCampaign(row) : null;
  }

  /** Replace a campaign's target groups (validating they belong to the workspace). */
  private async setTargets(
    workspaceId: string,
    campaignId: string,
    groupIds: string[],
  ): Promise<void> {
    await this.prisma.campaignTarget.deleteMany({ where: { campaignId } });
    if (!groupIds.length) return;
    const owned = await this.prisma.group.findMany({
      where: { id: { in: groupIds }, workspaceSlug: workspaceId },
      select: { id: true },
    });
    if (owned.length) {
      await this.prisma.campaignTarget.createMany({
        data: owned.map((g) => ({ campaignId, groupId: g.id })),
        skipDuplicates: true,
      });
    }
  }

  private scheduleData(dto: CreateCampaignDto | UpdateCampaignDto) {
    return {
      message: dto.message,
      scheduleType: dto.scheduleType,
      scheduleAt: dto.scheduleAt,
      scheduleTimes: dto.scheduleTimes,
      scheduleDays: dto.scheduleDays,
      startDate: dto.startDate,
      endDate: dto.endDate,
      attachments: dto.attachments as object | undefined,
      socialFormat: dto.socialFormat,
      postToWaStatus: dto.postToWaStatus,
      rotateAttachments: dto.rotateAttachments,
      prices: cleanPrices(dto.prices),
      addFooter: dto.addFooter,
      mentionAll: dto.mentionAll,
      ignoreGroupRules: dto.ignoreGroupRules,
      category: dto.category === undefined ? undefined : dto.category?.trim() || null,
      waLines: cleanLines(dto.waLines),
      tgLines: cleanLines(dto.tgLines),
      items: cleanItems(dto.items) as object[] | undefined,
      batchSize: dto.batchSize,
      batchPauseMin: dto.batchPauseMin,
      sendWindow: dto.sendWindow,
    };
  }

  /** Other campaigns of the brand, as the slot check needs them. */
  private async windowNeighbours(workspaceId: string, excludeId?: string) {
    return this.prisma.campaign.findMany({
      where: { workspaceSlug: workspaceId, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: {
        id: true, name: true, status: true, scheduleType: true, scheduleTimes: true,
        scheduleAt: true, scheduleDays: true, sendWindow: true,
      },
    });
  }

  /**
   * A campaign that carries a real schedule must be "programada" so the runner
   * picks it up. Otherwise a freshly created scheduled campaign stays "borrador"
   * and never fires — the tick only processes "programada"/"activa". A status the
   * user chose (including «borrador», to keep it saved without sending) is
   * always respected; only a missing one is inferred from the schedule.
   */
  private static scheduledStatus(
    status: CampaignStatus | undefined,
    scheduleType: string | undefined | null,
    scheduleAt: string | undefined | null,
    scheduleTimes: string[] | undefined | null,
  ): CampaignStatus | undefined {
    if (status) return status;
    const hasRecurring =
      (scheduleType === "daily" || scheduleType === "weekly") && (scheduleTimes?.length ?? 0) > 0;
    const hasOnce = scheduleType === "once" && Boolean(scheduleAt);
    return hasRecurring || hasOnce ? "programada" : status;
  }

  async create(workspaceId: string, actor: string, dto: CreateCampaignDto): Promise<Campaign> {
    await this.plans.assertWithinLimit(workspaceId, "campaigns", 1);
    checkDateRange(dto.startDate, dto.endDate);
    const initialStatus =
      CampaignsService.scheduledStatus(dto.status, dto.scheduleType, dto.scheduleAt, dto.scheduleTimes) ?? "borrador";
    const items = cleanItems(dto.items) ?? [];
    const sendWindow = dto.sendWindow
      ? checkSendWindow(
          {
            id: "",
            name: dto.name,
            status: initialStatus,
            scheduleType: dto.scheduleType ?? "once",
            scheduleTimes: dto.scheduleTimes ?? [],
            scheduleAt: dto.scheduleAt,
            scheduleDays: dto.scheduleDays ?? [],
            sendWindow: dto.sendWindow,
          },
          await this.windowNeighbours(workspaceId),
        )
      : null;
    assertReadyToSchedule(initialStatus, {
      message: dto.message,
      attachments: dto.attachments,
      items: items.length,
      targets: dto.targetGroups?.length ?? 0,
      channels: dto.channels,
      postToWaStatus: dto.postToWaStatus,
      scheduleType: dto.scheduleType ?? "once",
      scheduleAt: dto.scheduleAt,
    });
    const created = await this.db().campaign.create({
      data: {
        workspaceSlug: workspaceId,
        name: dto.name,
        status: initialStatus,
        channels: dto.channels ?? [],
        progress: dto.progress ?? 0,
        nextRunAt: dto.nextRunAt ? new Date(dto.nextRunAt) : null,
        accent: dto.accent,
        message: dto.message ?? "",
        scheduleType: dto.scheduleType ?? "once",
        scheduleAt: dto.scheduleAt,
        scheduleTimes: dto.scheduleTimes ?? [],
        scheduleDays: dto.scheduleDays ?? [],
        startDate: dto.startDate ?? null,
        endDate: dto.endDate ?? null,
        attachments: (dto.attachments as object) ?? [],
        socialFormat: dto.socialFormat,
        postToWaStatus: dto.postToWaStatus ?? false,
        rotateAttachments: dto.rotateAttachments ?? false,
        prices: cleanPrices(dto.prices) ?? {},
        addFooter: dto.addFooter ?? true,
        mentionAll: dto.mentionAll ?? false,
        ignoreGroupRules: dto.ignoreGroupRules ?? false,
        category: dto.category?.trim() || null,
        waLines: cleanLines(dto.waLines) ?? [],
        tgLines: cleanLines(dto.tgLines) ?? [],
        items: items as object[],
        batchSize: dto.batchSize ?? null,
        batchPauseMin: dto.batchPauseMin ?? null,
        sendWindow,
      },
    });
    if (dto.targetGroups) await this.setTargets(workspaceId, created.id, dto.targetGroups);
    await this.audit.record(workspaceId, actor, "campaign.create", created.id);
    const row = await this.prisma.campaign.findUnique({ where: { id: created.id }, ...WITH_COUNT });
    return mapCampaign(row!);
  }

  async update(
    workspaceId: string,
    actor: string,
    id: string,
    dto: UpdateCampaignDto,
  ): Promise<Campaign> {
    const existing = await this.db().campaign.findFirst({
      where: { id, workspaceSlug: workspaceId },
    });
    if (!existing) throw new NotFoundException("Campaña no encontrada.");
    checkDateRange(
      dto.startDate === undefined ? existing.startDate : dto.startDate,
      dto.endDate === undefined ? existing.endDate : dto.endDate,
    );
    // Activate a campaign that (now) carries a schedule but is still a draft, so
    // the runner fires it. Merges with the stored values since the update is partial.
    // A draft whose status wasn't touched is inferred again; a chosen status stays.
    const status =
      CampaignsService.scheduledStatus(
        dto.status ?? (existing.status === "borrador" ? undefined : (existing.status as CampaignStatus)),
        dto.scheduleType ?? existing.scheduleType,
        dto.scheduleAt ?? existing.scheduleAt,
        dto.scheduleTimes ?? (existing.scheduleTimes as string[] | null),
      ) ?? (existing.status as CampaignStatus);
    // Check again when it is being (re)scheduled: status, date or content changed.
    const reschedules =
      status !== existing.status ||
      dto.scheduleAt !== undefined ||
      dto.message !== undefined ||
      dto.items !== undefined ||
      dto.targetGroups !== undefined;
    if (reschedules) {
      assertReadyToSchedule(status, {
        message: dto.message ?? existing.message,
        attachments: dto.attachments ?? existing.attachments,
        items: (cleanItems(dto.items) ?? campaignItems(existing.items)).length,
        targets:
          dto.targetGroups?.length ?? (await this.prisma.campaignTarget.count({ where: { campaignId: id } })),
        channels: dto.channels ?? (existing.channels as string[]),
        postToWaStatus: dto.postToWaStatus ?? existing.postToWaStatus,
        scheduleType: dto.scheduleType ?? existing.scheduleType,
        scheduleAt: dto.scheduleAt ?? existing.scheduleAt,
      });
    }
    // The 3-hour slot is checked with the merged schedule (the update is partial).
    const sendWindow = dto.sendWindow === undefined ? existing.sendWindow : dto.sendWindow;
    const scheduleType = dto.scheduleType ?? existing.scheduleType;
    const clearsWindow = sendWindow && scheduleType !== "daily" && scheduleType !== "weekly" && dto.sendWindow === undefined;
    if (
      sendWindow &&
      !clearsWindow &&
      (dto.sendWindow !== undefined || dto.scheduleTimes !== undefined || dto.scheduleDays !== undefined || dto.scheduleType !== undefined || dto.status !== undefined)
    ) {
      checkSendWindow(
        {
          id,
          name: dto.name ?? existing.name,
          status,
          scheduleType,
          scheduleTimes: dto.scheduleTimes ?? existing.scheduleTimes,
          scheduleAt: dto.scheduleAt ?? existing.scheduleAt,
          scheduleDays: dto.scheduleDays ?? existing.scheduleDays,
          sendWindow,
        },
        await this.windowNeighbours(workspaceId, id),
      );
    }
    await this.prisma.campaign.update({
      where: { id },
      data: {
        name: dto.name,
        status,
        channels: dto.channels,
        progress: dto.progress,
        nextRunAt: dto.nextRunAt ? new Date(dto.nextRunAt) : undefined,
        accent: dto.accent,
        ...this.scheduleData(dto),
        // Switching to «una vez» drops the slot (it only applies to daily/weekly).
        ...(clearsWindow ? { sendWindow: null } : {}),
      },
    });
    if (dto.targetGroups) await this.setTargets(workspaceId, id, dto.targetGroups);
    await this.audit.record(workspaceId, actor, "campaign.update", id);
    const row = await this.prisma.campaign.findUnique({ where: { id }, ...WITH_COUNT });
    return mapCampaign(row!);
  }

  /**
   * Copy a campaign as a new draft: same message, images, channels, schedule,
   * prices and groups; no run history, progress or schedule activation.
   */
  async duplicate(workspaceId: string, actor: string, id: string): Promise<Campaign> {
    const src = await this.db().campaign.findFirst({
      where: { id, workspaceSlug: workspaceId },
      include: { targets: { select: { groupId: true } } },
    });
    if (!src) throw new NotFoundException("Campaña no encontrada.");
    await this.plans.assertWithinLimit(workspaceId, "campaigns", 1);
    const created = await this.prisma.campaign.create({
      data: {
        workspaceSlug: workspaceId,
        name: `${src.name} (copia)`.slice(0, 200),
        status: "borrador",
        channels: src.channels,
        accent: src.accent,
        message: src.message,
        scheduleType: src.scheduleType,
        scheduleAt: src.scheduleAt,
        scheduleTimes: src.scheduleTimes,
        scheduleDays: src.scheduleDays,
        attachments: src.attachments ?? [],
        rotateAttachments: src.rotateAttachments,
        socialFormat: src.socialFormat,
        postToWaStatus: src.postToWaStatus,
        prices: src.prices ?? {},
        addFooter: src.addFooter,
        mentionAll: src.mentionAll,
        ignoreGroupRules: src.ignoreGroupRules,
        category: src.category,
        waLines: src.waLines,
        tgLines: src.tgLines,
        items: src.items ?? [],
        targets: { create: src.targets.map((t) => ({ groupId: t.groupId })) },
      },
    });
    await this.audit.record(workspaceId, actor, "campaign.duplicate", `${id} → ${created.id}`);
    const row = await this.prisma.campaign.findUnique({ where: { id: created.id }, ...WITH_COUNT });
    return mapCampaign(row!);
  }

  async remove(workspaceId: string, actor: string, id: string): Promise<void> {
    const { count } = await this.db().campaign.deleteMany({
      where: { id, workspaceSlug: workspaceId },
    });
    if (count === 0) throw new NotFoundException("Campaña no encontrada.");
    await this.audit.record(workspaceId, actor, "campaign.delete", id);
  }

  /** Change status (pause/resume). */
  async setStatus(workspaceId: string, id: string, status: CampaignStatus): Promise<Campaign> {
    const existing = await this.db().campaign.findFirst({
      where: { id, workspaceSlug: workspaceId },
    });
    if (!existing) throw new NotFoundException("Campaña no encontrada.");
    // Resuming after «No enviar» on a one-time send: it gets a fresh notice
    // (and with «Solo con confirmación», a fresh confirmation).
    const resumed = status !== "pausada" && existing.status === "pausada";
    await this.prisma.campaign.update({
      where: { id },
      data: { status, ...(resumed ? { confirmSlot: null, confirmState: null, confirmFor: null } : {}) },
    });
    const row = await this.prisma.campaign.findUnique({ where: { id }, ...WITH_COUNT });
    return mapCampaign(row!);
  }

  /**
   * Emergency stop: pause every scheduled or running campaign of the brand. A
   * run in progress stops before its next group (it re-reads the status).
   */
  async pauseAll(workspaceId: string, actor: string): Promise<{ paused: number }> {
    const { count } = await this.db().campaign.updateMany({
      where: { workspaceSlug: workspaceId, status: { in: ["programada", "activa"] } },
      data: { status: "pausada" },
    });
    await this.audit.record(workspaceId, actor, "campaign.pause_all", String(count));
    return { paused: count };
  }

  /** Send history for a workspace (most recent first), optionally by campaign. */
  async logs(workspaceId: string, campaignId?: string) {
    if (!this.prisma.enabled) return [];
    return this.prisma.sendLog.findMany({
      where: { workspaceSlug: workspaceId, ...(campaignId ? { campaignId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
  }

  /**
   * What happened since `since` (the start of the user's day): each campaign run
   * with its first and last send, plus how the Inbox moved.
   */
  async activity(workspaceId: string, since: Date): Promise<DayActivity> {
    const empty = { since: since.toISOString(), runs: [], inbox: { received: 0, replied: 0, newChats: 0 } };
    if (!this.prisma.enabled) return empty;
    const [logs, received, replied, newChats] = await Promise.all([
      this.prisma.sendLog.findMany({
        where: { workspaceSlug: workspaceId, createdAt: { gte: since } },
        select: { campaignId: true, campaignName: true, runKey: true, target: true, ok: true, createdAt: true },
        orderBy: { createdAt: "asc" },
        take: 5000,
      }),
      this.prisma.message.count({
        where: { direction: "in", createdAt: { gte: since }, conversation: { workspaceSlug: workspaceId } },
      }),
      this.prisma.message.count({
        where: { direction: "out", createdAt: { gte: since }, conversation: { workspaceSlug: workspaceId } },
      }),
      this.prisma.conversation.count({ where: { workspaceSlug: workspaceId, createdAt: { gte: since } } }),
    ]);
    return { ...empty, runs: summarizeRuns(logs), inbox: { received, replied, newChats } };
  }

  /** Delete all send-log entries for a workspace. Returns how many were removed. */
  async clearLogs(workspaceId: string, actor: string): Promise<{ deleted: number }> {
    if (!this.prisma.enabled) return { deleted: 0 };
    const { count } = await this.prisma.sendLog.deleteMany({
      where: { workspaceSlug: workspaceId },
    });
    await this.audit.record(workspaceId, actor, "campaigns.logs.clear", `deleted=${count}`);
    return { deleted: count };
  }

  private static readonly EXPORT_COLUMNS = [
    "name",
    "status",
    "channels",
    "message",
    "scheduleType",
    "scheduleAt",
    "scheduleDays",
    "targets",
  ];

  /** Export campaigns as CSV. Recipients are the target group NAMES (portable). */
  async exportCsv(workspaceId: string): Promise<string> {
    const cols = CampaignsService.EXPORT_COLUMNS;
    if (!this.prisma.enabled) return toCsv([], cols);

    const groups = await this.prisma.group.findMany({
      where: { workspaceSlug: workspaceId },
      select: { id: true, name: true },
    });
    const nameById = new Map(groups.map((g) => [g.id, g.name] as const));

    const rows: Record<string, unknown>[] = [];
    let cursor: string | undefined;
    for (;;) {
      const batch = await this.prisma.campaign.findMany({
        where: { workspaceSlug: workspaceId },
        orderBy: { id: "asc" },
        take: 1000,
        include: { targets: { select: { groupId: true } } },
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (batch.length === 0) break;
      for (const c of batch) {
        const targetNames = c.targets
          .map((t) => nameById.get(t.groupId))
          .filter((n): n is string => Boolean(n));
        rows.push({
          name: c.name,
          status: c.status,
          channels: c.channels.join(";"),
          message: c.message,
          scheduleType: c.scheduleType,
          scheduleAt: c.scheduleAt ?? "",
          scheduleDays: c.scheduleDays.join(";"),
          targets: targetNames.join(";"),
        });
      }
      cursor = batch[batch.length - 1]!.id;
      if (batch.length < 1000) break;
    }
    return toCsv(rows, cols);
  }

  /**
   * Import campaigns from CSV. Dedupes by name; resolves recipient group names
   * to this workspace's groups (missing ones are reported, campaign still
   * created). Imported campaigns are always created as drafts ("borrador") so an
   * import never auto-launches a campaign.
   */
  async importCsv(workspaceId: string, actor: string, csv: string): Promise<CampaignImportResult> {
    const db = this.db();
    const records = parseCsv(csv);
    const MAX = 2000;
    if (records.length > MAX) {
      throw new BadRequestException(
        `Máximo ${MAX} filas por importación (recibidas ${records.length}).`,
      );
    }

    const [existing, groups] = await Promise.all([
      db.campaign.findMany({ where: { workspaceSlug: workspaceId }, select: { name: true } }),
      db.group.findMany({
        where: { workspaceSlug: workspaceId },
        select: { id: true, name: true },
      }),
    ]);
    const seen = new Set(existing.map((c) => c.name.toLowerCase()));
    const groupIdByName = new Map(groups.map((g) => [g.name.toLowerCase(), g.id] as const));

    const pick = (r: Record<string, string>, ...keys: string[]) => {
      for (const k of keys) {
        const v = r[k];
        if (v && v.trim()) return v.trim();
      }
      return "";
    };
    const splitList = (v: string) =>
      v
        .split(/[;,|]/)
        .map((s) => s.trim())
        .filter(Boolean);

    let skipped = 0;
    const errors: string[] = [];
    const schedules = ["once", "daily", "weekly"];

    // Phase 1: validate + dedupe + resolve recipient groups into a pending list.
    // Nothing is written yet, so the plan limit can reject the whole import
    // (402) before any campaign lands.
    const toCreate: {
      line: number;
      nameKey: string;
      groupIds: string[];
      data: Prisma.CampaignUncheckedCreateInput;
    }[] = [];

    for (let i = 0; i < records.length; i++) {
      const r = records[i]!;
      const line = i + 2; // +1 header, +1 to 1-index
      const name = pick(r, "name", "nombre");
      if (!name) {
        errors.push(`Fila ${line}: falta el nombre.`);
        continue;
      }
      const nameKey = name.toLowerCase();
      if (seen.has(nameKey)) {
        skipped++;
        continue;
      }

      const channels = splitList(pick(r, "channels", "canales")).filter((c): c is ChannelId =>
        (CHANNEL_IDS as readonly string[]).includes(c),
      );
      const scheduleTypeRaw = pick(r, "scheduleType", "programacion");
      const scheduleType = schedules.includes(scheduleTypeRaw) ? scheduleTypeRaw : "once";
      const scheduleDays = splitList(pick(r, "scheduleDays", "dias"))
        .map((d) => Number(d))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);

      // Resolve recipient group names → ids; report any that don't exist here.
      const targetNames = splitList(pick(r, "targets", "grupos", "destinatarios"));
      const groupIds: string[] = [];
      const missing: string[] = [];
      for (const gn of targetNames) {
        const id = groupIdByName.get(gn.toLowerCase());
        if (id) groupIds.push(id);
        else missing.push(gn);
      }
      if (missing.length) {
        errors.push(`Fila ${line} ("${name}"): grupos no encontrados: ${missing.join(", ")}.`);
      }

      toCreate.push({
        line,
        nameKey,
        groupIds,
        data: {
          workspaceSlug: workspaceId,
          name,
          status: "borrador", // never auto-launch an imported campaign
          channels,
          message: pick(r, "message", "mensaje"),
          scheduleType,
          scheduleAt: pick(r, "scheduleAt", "hora") || null,
          scheduleDays,
        },
      });
      seen.add(nameKey); // dedupe within the file too
    }

    // Phase 2: gate on the plan limit (402 when it would overflow), then write.
    await this.plans.assertWithinLimit(workspaceId, "campaigns", toCreate.length);

    let created = 0;
    for (const { line, groupIds, data } of toCreate) {
      try {
        const campaign = await db.campaign.create({ data });
        if (groupIds.length) {
          await db.campaignTarget.createMany({
            data: groupIds.map((groupId) => ({ campaignId: campaign.id, groupId })),
            skipDuplicates: true,
          });
        }
        created++;
      } catch (err) {
        errors.push(`Fila ${line}: ${(err as Error).message}`);
      }
    }
    await this.audit.record(
      workspaceId,
      actor,
      "campaigns.import",
      `created=${created} skipped=${skipped}`,
    );
    return { created, skipped, errors: errors.slice(0, 50) };
  }
}

/** «Confirmar envío» / «No enviar» on the notice before a scheduled send. */
export class DecideSendDto {
  @IsString() @MinLength(1) slot!: string;
  @IsIn(["confirm", "skip"]) decision!: "confirm" | "skip";
}

@ApiTags("campaigns")
@ApiBearerAuth()
@UseGuards(WorkspaceGuard)
@Controller("workspaces/:workspace/campaigns")
export class CampaignsController {
  constructor(
    private readonly service: CampaignsService,
    private readonly runner: CampaignRunner,
    private readonly access: WorkspaceAccessService,
  ) {}

  @Get()
  list(@WorkspaceId() workspaceId: string) {
    return this.service.list(workspaceId);
  }

  @Get("logs")
  logs(@WorkspaceId() workspaceId: string) {
    return this.service.logs(workspaceId);
  }

  /** «Lo que pasó hoy»: `since` = start of the user's day (ISO); default the last 24 h. */
  @Get("activity")
  activity(@WorkspaceId() workspaceId: string, @Query("since") since?: string) {
    const parsed = since ? new Date(since) : null;
    const from =
      parsed && !Number.isNaN(parsed.getTime()) && Date.now() - parsed.getTime() <= 8 * 86_400_000
        ? parsed
        : new Date(Date.now() - 86_400_000);
    return this.service.activity(workspaceId, from);
  }

  @Delete("logs")
  @Roles("Owner", "Admin")
  @UseGuards(RolesGuard)
  @HttpCode(200)
  clearLogs(@WorkspaceId() workspaceId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.clearLogs(workspaceId, user.email);
  }

  @Get("export")
  async export(@WorkspaceId() workspaceId: string): Promise<{ csv: string }> {
    return { csv: await this.service.exportCsv(workspaceId) };
  }

  @Post("import")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  importCsv(
    @WorkspaceId() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ImportCampaignsDto,
  ) {
    return this.service.importCsv(workspaceId, user.email, dto.csv);
  }

  @Get(":id")
  get(@WorkspaceId() workspaceId: string, @Param("id") id: string) {
    return this.service.get(workspaceId, id);
  }

  @Get(":id/logs")
  campaignLogs(@WorkspaceId() workspaceId: string, @Param("id") id: string) {
    return this.service.logs(workspaceId, id);
  }

  @Post("pause-all")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  @HttpCode(200)
  pauseAll(@WorkspaceId() workspaceId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.pauseAll(workspaceId, user.email);
  }

  @Post()
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  create(
    @WorkspaceId() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCampaignDto,
  ) {
    return this.service.create(workspaceId, user.email, dto);
  }

  @Patch(":id")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  update(
    @WorkspaceId() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: UpdateCampaignDto,
  ) {
    return this.service.update(workspaceId, user.email, id, dto);
  }

  @Delete(":id")
  @Roles("Owner", "Admin")
  @UseGuards(RolesGuard)
  @HttpCode(204)
  remove(
    @WorkspaceId() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.remove(workspaceId, user.email, id);
  }

  @Post(":id/duplicate")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  duplicate(
    @WorkspaceId() workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.service.duplicate(workspaceId, user.email, id);
  }

  @Post(":id/run")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  @HttpCode(200)
  async run(@WorkspaceId() workspaceId: string, @Param("id") id: string) {
    // Encola y responde al instante: antes la petición esperaba toda la campaña
    // (minutos, por el ritmo anti-ban) y el navegador/hosting la reintentaba,
    // lo que lanzaba la misma campaña dos veces.
    await this.service.get(workspaceId, id); // 404 si no existe
    if (await this.access.trialSendTaken(workspaceId)) {
      throw new HttpException(
        {
          statusCode: HttpStatus.PAYMENT_REQUIRED,
          code: "trial_send_used",
          message: "Tu prueba gratis incluye un solo envío de campaña y ya lo usaste. Elige un plan para seguir enviando.",
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    // Say up front why it can't go (no WhatsApp session, no groups…) instead
    // of queueing a run whose every send fails in the background.
    const problems = await this.runner.problems(workspaceId, id);
    if (problems.length > 0) throw new BadRequestException(`No se puede enviar todavía: ${problems.join(" ")}`);
    await this.runner.enqueue(workspaceId, id);
    return this.service.get(workspaceId, id);
  }

  /** Send again only to the groups that failed last time (no social posts). */
  @Post(":id/retry-failed")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  @HttpCode(200)
  async retryFailed(@WorkspaceId() workspaceId: string, @Param("id") id: string) {
    await this.service.get(workspaceId, id);
    const groups = await this.runner.failedGroups(workspaceId, id);
    if (groups.length === 0) throw new BadRequestException("No hay grupos fallidos que reintentar en esta campaña.");
    await this.runner.enqueue(workspaceId, id, groups);
    return { retried: groups.length };
  }

  @Post(":id/confirm-send")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  @HttpCode(200)
  confirmSend(
    @WorkspaceId() workspaceId: string,
    @Param("id") id: string,
    @Body() dto: DecideSendDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.runner.decideSend(workspaceId, id, dto.slot, dto.decision, user.email);
  }

  @Post(":id/pause")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  @HttpCode(200)
  pause(@WorkspaceId() workspaceId: string, @Param("id") id: string) {
    return this.service.setStatus(workspaceId, id, "pausada");
  }

  @Post(":id/resume")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  @HttpCode(200)
  resume(@WorkspaceId() workspaceId: string, @Param("id") id: string) {
    return this.service.setStatus(workspaceId, id, "programada");
  }
}

@Module({
  imports: [ProvidersModule, NotificationsModule, WhatsappModule],
  controllers: [CampaignsController],
  providers: [CampaignsService, CampaignRunner],
  exports: [CampaignRunner],
})
export class CampaignsModule {}
