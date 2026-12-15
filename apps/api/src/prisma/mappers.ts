import type {
  Automation as PAutomation,
  AutomationRun as PAutomationRun,
  AuditLog as PAuditLog,
  CalendarEvent as PCalendarEvent,
  Campaign as PCampaign,
  Connection as PConnection,
  Contact as PContact,
  ContactNote as PContactNote,
  Conversation as PConversation,
  Design as PDesign,
  Group as PGroup,
  MediaAsset as PMediaAsset,
  MediaFolder as PMediaFolder,
  Message as PMessage,
  Notification as PNotification,
  Post as PPost,
  Segment as PSegment,
  Form as PForm,
  Funnel as PFunnel,
  Sequence as PSequence,
  SequenceEnrollment as PSequenceEnrollment,
  Affiliate as PAffiliate,
  AffiliateEvent as PAffiliateEvent,
  Template as PTemplate,
} from "@prisma/client";
import { isDeadGroup } from "../modules/groups/group-activity";
import type {
  Automation,
  AutomationRun,
  AuditLogEntry,
  CalendarEvent,
  Campaign,
  ChannelId,
  Connection,
  Contact,
  ContactNote,
  ContactStage,
  Conversation,
  Design,
  DesignFormat,
  Group,
  MediaAsset,
  MediaFolder,
  MediaType,
  Message,
  Notification,
  Post,
  Segment,
  SegmentRule,
  Form,
  FormField,
  Funnel,
  FunnelPage,
  Sequence,
  SequenceStep,
  SequenceEnrollment,
  Affiliate,
  AffiliateEvent,
  Template,
} from "@nv/domain";
import { asLockWindow, detectGroupCountry } from "@nv/domain";

const iso = (d: Date | null | undefined): string | undefined => d?.toISOString();

function initials(name: string): string {
  return name
    .split(" ")
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export const mapContact = (c: PContact): Contact => ({
  id: c.id,
  name: c.name,
  phone: c.phone ?? undefined,
  email: c.email ?? undefined,
  company: c.company ?? undefined,
  tags: c.tags,
  stage: c.stage as ContactStage,
  createdAt: c.createdAt.toISOString(),
  lastContactAt: iso(c.lastContactAt),
  optOutAt: iso(c.optOutAt),
  optOutSource: (c.optOutSource as Contact["optOutSource"]) ?? undefined,
  consentAt: iso(c.consentAt),
  consentSource: c.consentSource ?? undefined,
  attribution: (c.attribution as unknown as Contact["attribution"]) ?? undefined,
  birthday: c.birthday ?? undefined,
  custom:
    c.custom && typeof c.custom === "object" && !Array.isArray(c.custom) && Object.keys(c.custom).length > 0
      ? (c.custom as Record<string, string>)
      : undefined,
});

export const mapContactNote = (n: PContactNote): ContactNote => ({
  id: n.id,
  contactId: n.contactId,
  body: n.body,
  author: n.author,
  createdAt: n.createdAt.toISOString(),
});

export const mapGroup = (g: PGroup): Group => ({
  id: g.id,
  name: g.name,
  channel: g.channel as ChannelId,
  kind: (g.kind as Group["kind"]) ?? "group",
  members: g.members,
  admins: g.admins,
  description: g.description ?? undefined,
  tags: g.tags,
  // Last message seen in the group (only the time is stored).
  lastActivityAt: iso(g.lastMessageAt),
  ...(g.channel === "wa" || g.channel === "tg" ? { inactive: isDeadGroup(g) } : {}),
  remoteJid: g.remoteJid ?? undefined,
  sendFrom: g.sendFrom ?? null,
  sendUntil: g.sendUntil ?? null,
  maxPerDay: g.maxPerDay ?? null,
  // The brand's number/account that is in the group and sends to it.
  line: g.channel === "tg" ? g.tgLine : g.waLine,
  synced: g.synced,
  excluded: g.excluded,
  category: g.category,
  requiresPrice: g.requiresPrice,
  requiresImage: g.requiresImage,
  forbidsAds: g.forbidsAds,
  onlyAdmins: g.onlyAdmins,
  meAdmin: g.meAdmin,
  lastOpenAt: iso(g.lastOpenAt) ?? null,
  lockWindow: asLockWindow(g.lockWindow),
  mentionAll: g.mentionAll,
  mentionAllAt: iso(g.mentionAllAt) ?? null,
  country: g.country,
  ownerJid: g.ownerJid,
  rulesCheckedAt: iso(g.rulesCheckedAt) ?? null,
  ...(() => {
    const d = detectGroupCountry(g);
    return { detectedCountry: d.country, countrySource: d.source };
  })(),
});

export const mapSegment = (s: PSegment, count = 0): Segment => ({
  id: s.id,
  name: s.name,
  count,
  color: s.color,
  match: (s.match as Segment["match"]) ?? "all",
  rules: (s.rules as unknown as SegmentRule[]) ?? [],
});

export const mapFunnel = (f: PFunnel): Funnel => ({
  id: f.id,
  name: f.name,
  steps: (f.steps as unknown as FunnelPage[]) ?? [],
  createdAt: f.createdAt.toISOString(),
});

export const mapSequence = (s: PSequence, enrolled = 0): Sequence => ({
  id: s.id,
  name: s.name,
  status: s.status === "paused" ? "paused" : "active",
  steps: (s.steps as unknown as SequenceStep[]) ?? [],
  enrolled,
  createdAt: s.createdAt.toISOString(),
});

export const mapSequenceEnrollment = (e: PSequenceEnrollment): SequenceEnrollment => ({
  id: e.id,
  contactId: e.contactId,
  contactName: e.contactName,
  stepIndex: e.stepIndex,
  status: e.status as SequenceEnrollment["status"],
  nextRunAt: iso(e.nextRunAt),
  createdAt: e.createdAt.toISOString(),
});

export const mapAffiliate = (a: PAffiliate): Affiliate => ({
  id: a.id,
  name: a.name,
  email: a.email,
  code: a.code,
  commissionPct: a.commissionPct,
  destinationUrl: a.destinationUrl ?? undefined,
  status: a.status === "paused" ? "paused" : "active",
  clicks: a.clicks,
  conversions: a.conversions,
  earnings: a.earnings,
  createdAt: a.createdAt.toISOString(),
});

export const mapAffiliateEvent = (e: PAffiliateEvent): AffiliateEvent => ({
  id: e.id,
  type: e.type === "conversion" ? "conversion" : "click",
  amount: e.amount ?? undefined,
  commission: e.commission ?? undefined,
  createdAt: e.createdAt.toISOString(),
});

export const mapForm = (f: PForm): Form => ({
  id: f.id,
  name: f.name,
  fields: (f.fields as unknown as FormField[]) ?? [],
  tags: f.tags ?? [],
  stage: f.stage as Form["stage"],
  submitLabel: f.submitLabel,
  successMessage: f.successMessage,
  redirectUrl: f.redirectUrl ?? undefined,
  views: f.views,
  submissions: f.submissions,
  createdAt: f.createdAt.toISOString(),
});

export const mapCampaign = (
  c: PCampaign & { _count?: { posts: number }; targets?: { groupId: string }[] },
): Campaign => ({
  id: c.id,
  name: c.name,
  status: c.status,
  channels: c.channels as ChannelId[],
  reach: null,
  posts: c._count?.posts ?? 0,
  ctr: null,
  progress: c.progress,
  nextRunAt: iso(c.nextRunAt) ?? null,
  accent: c.accent ?? undefined,
  message: c.message ?? "",
  scheduleType: (c.scheduleType as Campaign["scheduleType"]) ?? "once",
  scheduleAt: c.scheduleAt ?? null,
  scheduleTimes: c.scheduleTimes ?? [],
  scheduleDays: c.scheduleDays ?? [],
  startDate: c.startDate ?? null,
  endDate: c.endDate ?? null,
  sendWindow: c.sendWindow ?? null,
  attachments: (c.attachments as Campaign["attachments"]) ?? [],
  socialFormat: c.socialFormat ?? null,
  postToWaStatus: c.postToWaStatus ?? false,
  rotateAttachments: c.rotateAttachments ?? false,
  lastRunAt: iso(c.lastRunAt) ?? null,
  targetGroups: c.targets?.map((t) => t.groupId) ?? [],
  waLines: c.waLines ?? [],
  tgLines: c.tgLines ?? [],
  items: Array.isArray(c.items) ? (c.items as unknown as Campaign["items"]) : [],
  prices: (c.prices as Record<string, string> | null) ?? {},
  addFooter: c.addFooter ?? true,
  mentionAll: c.mentionAll ?? false,
  ignoreGroupRules: c.ignoreGroupRules ?? false,
  category: c.category ?? null,
  batchSize: c.batchSize ?? null,
  batchPauseMin: c.batchPauseMin ?? null,
  pendingGroups: c.pendingGroups?.length ?? 0,
  pendingAt: iso(c.pendingAt) ?? null,
  confirmSlot: c.confirmSlot ?? null,
  confirmState: (c.confirmState as Campaign["confirmState"]) ?? null,
  confirmFor: iso(c.confirmFor) ?? null,
});

export const mapPost = (p: PPost & { campaign?: { name: string } | null }): Post => ({
  id: p.id,
  channel: p.channel as ChannelId,
  title: p.title,
  copy: p.copy ?? undefined,
  scheduledAt: iso(p.scheduledAt) ?? null,
  status: p.status,
  campaignId: p.campaignId ?? undefined,
  campaignName: p.campaign?.name,
  hashtags: p.hashtags,
  attachments: (p.attachments as Post["attachments"]) ?? [],
});

export const mapConnection = (c: PConnection): Connection => ({
  id: c.id,
  channel: c.channel as ChannelId,
  handle: c.handle,
  status: c.status,
  token: c.token ?? undefined,
  expiresAt: iso(c.expiresAt),
  webhookStatus: c.webhookStatus ?? undefined,
  permissions: c.permissions,
});

export const mapMediaFolder = (f: PMediaFolder & { _count?: { assets: number } }): MediaFolder => ({
  id: f.id,
  label: f.label,
  count: f._count?.assets ?? 0,
});

export const mapMediaAsset = (a: PMediaAsset): MediaAsset => ({
  id: a.id,
  type: a.type as MediaType,
  title: a.title,
  folderId: a.folderId ?? "",
  tag: a.tag ?? undefined,
  url: a.url ?? undefined,
});

export const mapTemplate = (t: PTemplate): Template => ({
  id: t.id,
  name: t.name,
  category: t.category,
  body: t.body,
  uses: t.uses,
});

export const mapAutomation = (a: PAutomation & { _count?: { waits?: number } }): Automation => ({
  id: a.id,
  name: a.name,
  status: a.status === "activo" ? "activo" : "pausado",
  runs: a.runs,
  description: a.description ?? "",
  nodes: (a.nodes as unknown as Automation["nodes"]) ?? [],
  edges: (a.edges as unknown as Automation["edges"]) ?? [],
  webhookUrl: a.webhookUrl ?? undefined,
  waiting: a._count?.waits,
});

const RUN_STATUSES = ["ok", "skipped", "waiting", "error"] as const;

export const mapAutomationRun = (r: PAutomationRun): AutomationRun => ({
  id: r.id,
  trigger: r.trigger === "resume" || r.trigger === "inactive" || r.trigger === "birthday" ? r.trigger : "message",
  contactHandle: r.contactHandle,
  contactName: r.contactName ?? undefined,
  status: (RUN_STATUSES as readonly string[]).includes(r.status) ? (r.status as AutomationRun["status"]) : "error",
  steps: Array.isArray(r.steps) ? (r.steps as unknown as AutomationRun["steps"]) : [],
  error: r.error ?? undefined,
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt?.toISOString(),
});

export const mapDesign = (d: PDesign): Design => ({
  id: d.id,
  name: d.name,
  format: (d.format as DesignFormat) ?? "square",
  layers: (d.layers as unknown as Design["layers"]) ?? [],
  updatedAt: d.updatedAt.toISOString(),
});

export const mapCalendarEvent = (e: PCalendarEvent): CalendarEvent => ({
  id: e.id,
  date: e.date.toISOString(),
  channel: e.channel as ChannelId,
  title: e.title,
  campaignId: e.campaignId ?? undefined,
});

/** `last` = newest message of the thread (drives preview, ordering and the "needs reply" dot). */
export const mapConversation = (c: PConversation, last?: PMessage | null): Conversation => ({
  id: c.id,
  channel: c.channel as ChannelId,
  contactName: c.contactName,
  contactInitials: initials(c.contactName),
  contactHandle: c.contactHandle ?? undefined,
  preview: last?.text.slice(0, 140) ?? "",
  // Incoming messages not opened yet (or marked «no leído» by hand).
  unread: c.unreadCount ?? 0,
  lastMessageAt: (last?.createdAt ?? c.createdAt).toISOString(),
  assignee: c.assignee ?? undefined,
  labels: c.labels ?? [],
  resolved: c.resolved,
  ...(c.savedName ? { savedName: true } : {}),
  // Open chat whose last message came from the contact: someone has to answer.
  ...(!c.resolved && last?.direction === "in" ? { waitingSince: last.createdAt.toISOString() } : {}),
});

export const mapMessage = (m: PMessage): Message => ({
  id: m.id,
  conversationId: m.conversationId,
  direction: m.direction === "in" ? "in" : m.direction === "note" ? "note" : "out",
  text: m.text,
  at: m.createdAt.toISOString(),
  ...(m.direction === "note" && m.author ? { author: m.author } : {}),
});

export const mapNotification = (n: PNotification): Notification => ({
  id: n.id,
  type: (n.type as Notification["type"]) ?? "info",
  title: n.title,
  meta: n.meta ?? undefined,
  ...(n.recipient ? { personal: true } : {}),
  ...(n.actions ? { actions: n.actions as unknown as Notification["actions"] } : {}),
  read: n.read,
  createdAt: n.createdAt.toISOString(),
});

export const mapAuditLog = (a: PAuditLog): AuditLogEntry => ({
  id: a.id,
  actor: a.actor,
  action: a.action,
  target: a.target ?? undefined,
  createdAt: a.createdAt.toISOString(),
});
