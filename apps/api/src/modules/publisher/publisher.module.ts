import { createHash, randomBytes } from "node:crypto";

import {
  BadRequestException,
  Body,
  CanActivate,
  ConflictException,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiExcludeController, ApiTags } from "@nestjs/swagger";
import {
  PUBLISHER_DEFAULT_WAIT_HOURS,
  PUBLISHER_FLOWS,
  PUBLISHER_MAX_WAIT_HOURS,
  publisherDecided,
  publisherNetwork,
  publisherNetworks,
  publisherStatusFromResults,
  type PublisherItem,
  type PublisherNetwork,
  type PublisherResult,
  type PublisherSetup,
  type PublisherStatus,
} from "@nv/domain";
import type { Prisma, PublisherItem as PublisherRow, PublisherKey } from "@prisma/client";
import type { Request } from "express";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

import { Public } from "../../auth/decorators/public.decorator";
import { Roles } from "../../auth/decorators/roles.decorator";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import { RolesGuard } from "../../auth/guards/roles.guard";
import type { AuthenticatedUser } from "../../auth/auth.types";
import { AuditLogger } from "../../common/audit-logger.service";
import { WorkspaceId } from "../../common/tenant/workspace.decorator";
import { WorkspaceGuard } from "../../common/tenant/workspace.guard";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationsModule, NotificationsService } from "../notifications/notifications.module";

const LIST_LIMIT = 300;
const KEY_PREFIX = "nvp_";
const HTTP_URL = /^https?:\/\/[^\s]+$/i;

/** SHA-256 of a key: only this is stored, never the key itself. */
export function hashPublisherKey(key: string): string {
  return createHash("sha256").update(key.trim()).digest("hex");
}

/** «nvp_» + 32 random bytes (base64url). */
export function newPublisherKey(): string {
  return KEY_PREFIX + randomBytes(32).toString("base64url");
}

/** The key from «Authorization: Bearer …» or «X-Publicador-Llave». */
export function keyFromRequest(req: Pick<Request, "header">): string | null {
  const auth = req.header("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1];
  const key = (bearer ?? req.header("x-publicador-llave") ?? "").trim();
  return key.startsWith(KEY_PREFIX) && key.length > KEY_PREFIX.length + 20 ? key : null;
}

function cleanUrl(value: string | null | undefined, field: string): string | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  if (!HTTP_URL.test(v)) throw new BadRequestException(`«${field}» debe ser un enlace http(s).`);
  return v;
}

export function mapPublisherItem(row: PublisherRow): PublisherItem {
  return {
    id: row.id,
    flow: row.flow,
    name: row.name,
    url: row.url,
    text: row.text,
    report: row.report,
    imageUrl: row.imageUrl,
    networks: publisherNetworks(row.networks),
    status: row.status as PublisherStatus,
    results: (row.results as Partial<Record<PublisherNetwork, PublisherResult>> | null) ?? {},
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapSetup(row: PublisherKey | null): PublisherSetup {
  return {
    hasKey: !!row,
    keyHint: row?.hint ?? null,
    keyCreatedAt: row?.createdAt.toISOString() ?? null,
    lastUsedAt: row?.lastUsedAt?.toISOString() ?? null,
  };
}

/**
 * What n8n reads while it waits. `data.approved` has the same shape as the
 * Telegram «sendAndWait» answer, so the flows' «¿La aprobaste?» works as is.
 */
export function decisionView(item: PublisherItem) {
  const decided = publisherDecided(item.status);
  return {
    id: item.id,
    estado: item.status,
    decidida: decided,
    data:
      item.status === "propuesta" || item.status === "vencida"
        ? {}
        : { approved: item.status !== "descartada" },
    decididaPor: item.decidedBy,
  };
}

// ---- DTOs -----------------------------------------------------------------

export class ProposalDto {
  @IsIn(PUBLISHER_FLOWS) flujo!: string;
  @IsString() @MinLength(1) @MaxLength(300) clave!: string;
  @IsString() @MinLength(1) @MaxLength(200) nombre!: string;
  @IsString() @MinLength(1) @MaxLength(2000) url!: string;
  @IsString() @MinLength(1) @MaxLength(5000) texto!: string;
  @IsOptional() @IsString() @MaxLength(6000) informe?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) imagen?: string | null;
  @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) redes!: string[];
  @IsOptional() @IsInt() @Min(1) @Max(PUBLISHER_MAX_WAIT_HOURS) esperarHoras?: number;
}

export class ResultDto {
  @IsOptional() @IsString() @MaxLength(60) id?: string;
  @IsIn(PUBLISHER_FLOWS) flujo!: string;
  @IsString() @MinLength(1) @MaxLength(300) clave!: string;
  @IsOptional() @IsString() @MaxLength(200) nombre?: string;
  @IsOptional() @IsString() @MaxLength(2000) url?: string;
  @IsOptional() @IsString() @MaxLength(5000) texto?: string;
  @IsOptional() @IsString() @MaxLength(2000) imagen?: string | null;
  @IsString() @MinLength(1) @MaxLength(20) red!: string;
  @IsBoolean() ok!: boolean;
  @IsOptional() @IsString() @MaxLength(2000) enlace?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) error?: string | null;
}

export class DecisionDto {
  @IsIn(["aprobar", "descartar"]) decision!: "aprobar" | "descartar";
}

// ---- Service --------------------------------------------------------------

@Injectable()
export class PublisherService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogger,
    private readonly notifications: NotificationsService,
  ) {}

  private db() {
    if (!this.prisma.enabled) throw new ServiceUnavailableException("Base de datos no configurada.");
    return this.prisma;
  }

  /** Proposals nobody answered in time turn «vencida» (n8n then stops waiting). */
  async expire(workspaceSlug: string, now = new Date()): Promise<number> {
    const { count } = await this.db().publisherItem.updateMany({
      where: { workspaceSlug, status: "propuesta", expiresAt: { lt: now } },
      data: { status: "vencida" },
    });
    return count;
  }

  async list(workspaceSlug: string): Promise<PublisherItem[]> {
    await this.expire(workspaceSlug);
    const rows = await this.db().publisherItem.findMany({
      where: { workspaceSlug },
      orderBy: { createdAt: "desc" },
      take: LIST_LIMIT,
    });
    return rows.map(mapPublisherItem);
  }

  async decide(workspaceSlug: string, actor: string, id: string, decision: "aprobar" | "descartar") {
    await this.expire(workspaceSlug);
    const status: PublisherStatus = decision === "aprobar" ? "aprobada" : "descartada";
    const { count } = await this.db().publisherItem.updateMany({
      where: { id, workspaceSlug, status: "propuesta" },
      data: { status, decidedBy: actor, decidedAt: new Date() },
    });
    const row = await this.db().publisherItem.findFirst({ where: { id, workspaceSlug } });
    if (!row) throw new NotFoundException("Propuesta no encontrada.");
    if (count === 0) {
      throw new ConflictException(
        row.status === "vencida"
          ? "Esta propuesta ya venció: n8n dejó de esperar. Saldrá de nuevo otro día."
          : "Esta propuesta ya fue respondida.",
      );
    }
    await this.audit.record(workspaceSlug, actor, `publisher.${decision}`, id);
    return mapPublisherItem(row);
  }

  // -- key ------------------------------------------------------------------

  async setup(workspaceSlug: string): Promise<PublisherSetup> {
    return mapSetup(await this.db().publisherKey.findUnique({ where: { workspaceSlug } }));
  }

  async newKey(workspaceSlug: string, actor: string) {
    const key = newPublisherKey();
    const data = { hash: hashPublisherKey(key), hint: key.slice(-4), createdBy: actor, createdAt: new Date(), lastUsedAt: null };
    const row = await this.db().publisherKey.upsert({
      where: { workspaceSlug },
      create: { workspaceSlug, ...data },
      update: data,
    });
    await this.audit.record(workspaceSlug, actor, "publisher.key");
    return { key, setup: mapSetup(row) };
  }

  async removeKey(workspaceSlug: string, actor: string): Promise<PublisherSetup> {
    await this.db().publisherKey.deleteMany({ where: { workspaceSlug } });
    await this.audit.record(workspaceSlug, actor, "publisher.key.remove");
    return mapSetup(null);
  }

  /** The brand a key belongs to, or null. Notes the use (at most once a minute). */
  async brandForKey(key: string): Promise<string | null> {
    if (!this.prisma.enabled) return null;
    const row = await this.prisma.publisherKey.findUnique({ where: { hash: hashPublisherKey(key) } });
    if (!row) return null;
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      await this.prisma.publisherKey.update({ where: { workspaceSlug: row.workspaceSlug }, data: { lastUsedAt: new Date() } });
    }
    return row.workspaceSlug;
  }

  // -- n8n --------------------------------------------------------------------

  /**
   * A new proposal. If the same tool is already waiting, that one is returned
   * (n8n retried). If it was already answered (and n8n forgot), `repeated` is
   * true and nothing changes: n8n must not publish it again.
   */
  async propose(
    workspaceSlug: string,
    dto: ProposalDto,
    now = new Date(),
  ): Promise<{ item: PublisherItem; repeated: boolean }> {
    const networks = publisherNetworks(dto.redes);
    if (!networks.length) throw new BadRequestException("«redes» debe incluir Facebook, Instagram o TikTok.");
    const url = cleanUrl(dto.url, "url")!;
    const imageUrl = cleanUrl(dto.imagen, "imagen");
    const hours = dto.esperarHoras ?? PUBLISHER_DEFAULT_WAIT_HOURS;
    const fresh = {
      name: dto.nombre.trim(),
      url,
      text: dto.texto.trim(),
      report: dto.informe?.trim() || null,
      imageUrl,
      networks,
      status: "propuesta",
      results: {},
      decidedBy: null,
      decidedAt: null,
      expiresAt: new Date(now.getTime() + hours * 3_600_000),
    } satisfies Prisma.PublisherItemUpdateInput;
    const where = { workspaceSlug_flow_key: { workspaceSlug, flow: dto.flujo, key: dto.clave } };
    const existing = await this.db().publisherItem.findUnique({ where });
    if (existing && existing.status === "propuesta" && (!existing.expiresAt || existing.expiresAt > now)) {
      // Already waiting (n8n retried): keep the same proposal.
      return { item: mapPublisherItem(existing), repeated: false };
    }
    if (existing && existing.status !== "vencida" && existing.status !== "propuesta") {
      return { item: mapPublisherItem(existing), repeated: true };
    }
    const row = existing
      ? await this.db().publisherItem.update({ where: { id: existing.id }, data: fresh })
      : await this.db().publisherItem.create({ data: { workspaceSlug, flow: dto.flujo, key: dto.clave, ...fresh } });
    await this.notifications.create(workspaceSlug, {
      type: "info",
      title: `NV Publicador: nueva propuesta «${row.name}»`,
      meta: "Apruébala o descártala en NV Publicador.",
    });
    return { item: mapPublisherItem(row), repeated: false };
  }

  async decision(workspaceSlug: string, id: string) {
    await this.expire(workspaceSlug);
    const row = await this.db().publisherItem.findFirst({ where: { id, workspaceSlug } });
    if (!row) throw new NotFoundException("Propuesta no encontrada.");
    return decisionView(mapPublisherItem(row));
  }

  async result(workspaceSlug: string, dto: ResultDto): Promise<PublisherItem> {
    const network = publisherNetwork(dto.red);
    if (!network) throw new BadRequestException("«red» debe ser Facebook, Instagram o TikTok.");
    // n8n may send a placeholder like «(Facebook no devolvió el id)»: keep only real links.
    const link = HTTP_URL.test((dto.enlace ?? "").trim()) ? dto.enlace!.trim() : null;
    const entry: PublisherResult = {
      ok: dto.ok,
      link,
      error: dto.ok ? null : (dto.error?.trim() || "Sin detalle").slice(0, 1000),
      at: new Date().toISOString(),
    };
    let row =
      (dto.id ? await this.db().publisherItem.findFirst({ where: { id: dto.id, workspaceSlug } }) : null) ??
      (await this.db().publisherItem.findUnique({
        where: { workspaceSlug_flow_key: { workspaceSlug, flow: dto.flujo, key: dto.clave } },
      }));
    if (!row) {
      // Published without asking (publicarSinAprobacion): it still goes to the history.
      if (!dto.nombre || !dto.url) throw new BadRequestException("Falta «nombre» o «url».");
      row = await this.db().publisherItem.create({
        data: {
          workspaceSlug,
          flow: dto.flujo,
          key: dto.clave,
          name: dto.nombre.trim(),
          url: cleanUrl(dto.url, "url")!,
          text: dto.texto?.trim() ?? "",
          imageUrl: cleanUrl(dto.imagen, "imagen"),
          networks: [network],
          status: "aprobada",
          decidedBy: "n8n (sin preguntar)",
          decidedAt: new Date(),
        },
      });
    }
    const results = { ...((row.results as Record<string, PublisherResult> | null) ?? {}), [network]: entry };
    const networks = publisherNetworks([...row.networks, network]);
    const status = publisherStatusFromResults(networks, results);
    const updated = await this.db().publisherItem.update({
      where: { id: row.id },
      data: { results: results as unknown as Prisma.InputJsonValue, networks, status },
    });
    if (!entry.ok) {
      await this.notifications.create(workspaceSlug, {
        type: "error",
        title: `NV Publicador: no se publicó «${updated.name}» en ${network === "tiktok" ? "TikTok" : network === "instagram" ? "Instagram" : "Facebook"}`,
        meta: entry.error,
      });
    }
    return mapPublisherItem(updated);
  }
}

// ---- Guards & controllers ---------------------------------------------------

/** Requests from n8n carry the brand's key; it decides which brand they act on. */
@Injectable()
export class PublisherKeyGuard implements CanActivate {
  constructor(private readonly service: PublisherService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { publisherBrand?: string }>();
    const key = keyFromRequest(req);
    if (!key) throw new UnauthorizedException("Falta la llave de NV Publicador (Authorization: Bearer nvp_…).");
    const brand = await this.service.brandForKey(key);
    if (!brand) throw new UnauthorizedException("Llave de NV Publicador no válida. Crea una nueva en el panel.");
    req.publisherBrand = brand;
    return true;
  }
}

const brandOf = (req: Request & { publisherBrand?: string }) => req.publisherBrand!;


/** n8n → panel: proposals, the brand's answer and the results per network. */
@ApiExcludeController()
@Controller("publicador")
export class PublisherN8nController {
  constructor(private readonly service: PublisherService) {}

  @Public()
  @UseGuards(PublisherKeyGuard)
  @Get("ping")
  async ping(@Req() req: Request) {
    return { ok: true, marca: brandOf(req) };
  }

  @Public()
  @UseGuards(PublisherKeyGuard)
  @Post("propuestas")
  @HttpCode(201)
  async propose(@Req() req: Request, @Body() dto: ProposalDto) {
    const { item, repeated } = await this.service.propose(brandOf(req), dto);
    // Already answered before: tell n8n «decided, not approved» so it never publishes twice.
    return repeated ? { ...decisionView(item), decidida: true, repetida: true, data: { approved: false } } : decisionView(item);
  }

  @Public()
  @UseGuards(PublisherKeyGuard)
  @Get("propuestas/:id")
  decision(@Req() req: Request, @Param("id") id: string) {
    return this.service.decision(brandOf(req), id);
  }

  @Public()
  @UseGuards(PublisherKeyGuard)
  @Post("resultados")
  @HttpCode(200)
  async result(@Req() req: Request, @Body() dto: ResultDto) {
    const item = await this.service.result(brandOf(req), dto);
    return { id: item.id, estado: item.status };
  }
}

@ApiTags("publisher")
@ApiBearerAuth()
@UseGuards(WorkspaceGuard)
@Controller("workspaces/:workspace/publisher")
export class PublisherController {
  constructor(private readonly service: PublisherService) {}

  @Get()
  list(@WorkspaceId() ws: string) {
    return this.service.list(ws);
  }

  @Get("setup")
  setup(@WorkspaceId() ws: string) {
    return this.service.setup(ws);
  }

  @Post("key")
  @Roles("Owner", "Admin")
  @UseGuards(RolesGuard)
  newKey(@WorkspaceId() ws: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.newKey(ws, user.email);
  }

  @Delete("key")
  @Roles("Owner", "Admin")
  @UseGuards(RolesGuard)
  removeKey(@WorkspaceId() ws: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.removeKey(ws, user.email);
  }

  @Post(":id/decision")
  @Roles("Owner", "Admin", "Editor")
  @UseGuards(RolesGuard)
  @HttpCode(200)
  decide(
    @WorkspaceId() ws: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: DecisionDto,
  ) {
    return this.service.decide(ws, user.email, id, dto.decision);
  }
}

@Module({
  imports: [NotificationsModule],
  controllers: [PublisherController, PublisherN8nController],
  providers: [PublisherService, PublisherKeyGuard],
})
export class PublisherModule {}
