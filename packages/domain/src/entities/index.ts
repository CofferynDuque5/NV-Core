import type {
  AutomationNodeType,
  CampaignStatus,
  ChannelId,
  ConnectionStatus,
  ContactStage,
  MediaType,
  FormFieldKey,
  FunnelStepType,
  SequenceChannel,
  ModuleId,
  PostStatus,
  TaskPriority,
  TaskStatus,
  PaymentCurrency,
  PaymentMethodKind,
  PaymentStatus,
  Role,
  SegmentField,
  SegmentMatch,
  SegmentOperator,
  WorkspaceKind,
} from "../enums";
import type { SalesPlanId } from "../config/sales-plans";

/**
 * Domain entities.
 *
 * These describe the SHAPE of platform data only. No records are declared
 * here — the application starts empty and data will arrive from the backend
 * (phase 2) via the service layer.
 */

export interface Workspace {
  id: string;
  /** URL slug, e.g. "nv-streaming". */
  slug: string;
  name: string;
  kind: WorkspaceKind;
  /** Accent color (hex) used for branding. */
  accent: string;
  /** 1–2 letter monogram. */
  initials: string;
  /** Short tagline describing the vertical. */
  tagline?: string;
  /** Core modules enabled for this workspace. */
  enabledModules: ModuleId[];
  /** What the brand wants to achieve first (see WORKSPACE_GOALS). */
  goals?: string[];
  /** Built-in demo brand (cannot be renamed or deleted). */
  builtin?: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  online: boolean;
  avatarColor: string;
  plan?: string;
}

export interface TeamMember extends User {}

export interface RoleDefinition {
  id: string;
  name: Role | string;
  description: string;
  userCount: number;
}

export interface PermissionRow {
  permission: string;
  /** One boolean per role, aligned with the roles matrix header. */
  roles: boolean[];
}

export interface Channel {
  id: ChannelId;
  name: string;
  color: string;
  softColor: string;
}

export interface ConnectionLog {
  id: string;
  label: string;
  when: string;
  color?: string;
}

export interface Connection {
  id: string;
  channel: ChannelId;
  handle: string;
  status: ConnectionStatus;
  metric?: string;
  token?: string;
  expiresAt?: string;
  webhookStatus?: string;
  permissions?: string[];
  logs?: ConnectionLog[];
}

/** Media descriptor attached to a campaign. */
export interface CampaignAttachment {
  url?: string;
  kind?: "image" | "video" | "document" | string;
  mime?: string | null;
  filename?: string | null;
  path?: string;
}

/**
 * One extra message of a campaign, usually one product: its own text (with
 * {{precio}} from its own prices) and its own image. Sent to every target
 * group after the main message, a few seconds apart.
 */
export interface CampaignItem {
  /** Tienda product it came from (null = written by hand). */
  productId?: string | null;
  /** Short name shown in the panel and in the Historial. */
  name: string;
  text: string;
  attachments?: CampaignAttachment[];
  /** Price per currency for {{precio}} in this message. */
  prices?: Record<string, string>;
}

export interface Campaign {
  id: string;
  name: string;
  status: CampaignStatus;
  channels: ChannelId[];
  reach: string | null;
  posts: number;
  ctr: string | null;
  /** 0–100 completion. */
  progress: number;
  nextRunAt: string | null;
  accent?: string;
  /** Message body sent to WhatsApp groups (supports {{variables}}). */
  message?: string;
  /** "once" | "daily" | "weekly". */
  scheduleType?: "once" | "daily" | "weekly";
  /** once → ISO datetime; daily/weekly → "HH:MM". */
  scheduleAt?: string | null;
  /** daily/weekly → multiple send times per day ["HH:MM", …]. */
  scheduleTimes?: string[];
  /** weekly → days of week (0=Sun … 6=Sat). */
  scheduleDays?: number[];
  /** daily/weekly → only sends from this day ("YYYY-MM-DD", inclusive). */
  startDate?: string | null;
  /** daily/weekly → last day it sends ("YYYY-MM-DD", inclusive); then it completes. */
  endDate?: string | null;
  /** «Horario recomendado»: start «HH:MM» of the campaign's own 3-hour slot of the day; null = none. */
  sendWindow?: string | null;
  attachments?: CampaignAttachment[];
  /** IG format: "feed" | "reel" | "story" | "carousel". */
  socialFormat?: string | null;
  /** When true, also publish to the connected WhatsApp Status (Estados). */
  postToWaStatus?: boolean;
  /** When true, sends rotate through the attachments (one image per run). */
  rotateAttachments?: boolean;
  /** Ids of the WhatsApp groups this campaign targets. */
  targetGroups?: string[];
  /** WhatsApp numbers (lines) it sends from; empty = every number of the brand. */
  waLines?: number[];
  /** Telegram accounts (lines) it sends from; empty = every account of the brand. */
  tgLines?: number[];
  /** Extra messages, one per product, each with its own text and image. */
  items?: CampaignItem[];
  /** Price per currency for {{precio}}: { VES: "350", COP: "40.000" }. */
  prices?: Record<string, string>;
  /** Add the brand links + NV Marketing credit to group messages. */
  addFooter?: boolean;
  /** «@todos»: mention every member in the groups that allow it (visible @ list). */
  mentionAll?: boolean;
  /** «Ignorar reglas de los grupos»: goes to every chosen group (not set-apart or closed ones) whatever its rules, hours or daily limit. */
  ignoreGroupRules?: boolean;
  /** Category the team files it under; null = «Sin categoría». */
  category?: string | null;
  lastRunAt?: string | null;
  /** Batches: after `batchSize` groups, pause `batchPauseMin` minutes (null = default pacing). */
  batchSize?: number | null;
  batchPauseMin?: number | null;
  /** Groups waiting for their sending hours, and when they go. */
  pendingGroups?: number;
  pendingAt?: string | null;
  /** The next scheduled send waiting on «Confirmar» / «No enviar». */
  confirmSlot?: string | null;
  confirmState?: "pending" | "confirmed" | "skipped" | null;
  /** When that send happens. */
  confirmFor?: string | null;
}

export interface Post {
  id: string;
  channel: ChannelId;
  title: string;
  copy?: string;
  scheduledAt: string | null;
  status: PostStatus;
  campaignId?: string;
  campaignName?: string;
  hashtags?: string[];
  /** Media descriptors (shared with the content editor preview). */
  attachments?: CampaignAttachment[];
  stats?: Record<string, string>;
}

/** One delivery attempt (WhatsApp group or social) in the send history. */
export interface SendLogEntry {
  id: string;
  campaignId?: string | null;
  campaignName?: string | null;
  groupId?: string | null;
  groupName?: string | null;
  /** "wa" | "facebook" | "instagram". */
  target?: string | null;
  postId?: string | null;
  format?: string | null;
  preview?: string | null;
  ok: boolean;
  error?: string | null;
  createdAt: string;
}

export interface Contact {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  company?: string;
  tags: string[];
  stage: ContactStage;
  createdAt: string;
  lastContactAt?: string;
  avatarHue?: number;
  /** Set when the contact asked not to receive automated messages. */
  optOutAt?: string;
  optOutSource?: "keyword" | "manual";
  /** When consent to receive messages was recorded, and how. */
  consentAt?: string;
  consentSource?: string;
  /** Where the contact first came from (forms and funnels only). */
  attribution?: LeadAttribution;
  /** «YYYY-MM-DD» or «MM-DD» when the year is unknown. */
  birthday?: string;
  /** Values of the brand's custom fields, by field key. */
  custom?: Record<string, string>;
}

/**
 * First-touch origin of a lead, captured when it submits a public form or
 * funnel. Only what the visitor's own URL and browser said; nothing inferred.
 */
export interface LeadAttribution {
  /** utm_source, else the referring site's host, else "directo". */
  source: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  /** Page the visitor was on (origin + path; query string removed). */
  landingUrl?: string;
  /** Referring page (origin + path). */
  referrer?: string;
  via: "form" | "funnel";
  formId?: string;
  formName?: string;
  funnelId?: string;
  funnelName?: string;
  capturedAt: string;
}

/** What a public page sends about the visit; the server cleans it. */
export interface AttributionInput {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  landingUrl?: string;
  referrer?: string;
  funnelId?: string;
}

/** Result of a bulk contact CSV import. */
export interface ContactImportResult {
  /** Created (or, in a preview, that would be created). */
  created: number;
  /** Already in Contactos (same email or phone) or repeated in the file. */
  skipped: number;
  errors: string[];
  /** true when nothing was saved (preview). */
  dryRun?: boolean;
}

export interface Group {
  id: string;
  name: string;
  channel: ChannelId;
  /** "group" (chat) or "channel" (broadcast, e.g. a Telegram channel). */
  kind?: "group" | "channel";
  members: number;
  admins: number;
  description?: string;
  tags: string[];
  lastActivityAt?: string;
  avatarHue?: number;
  /** WhatsApp group JID (present when synced from Baileys). */
  remoteJid?: string;
  /** The brand's WhatsApp number / Telegram account (line) that is in it and sends to it. */
  line?: number;
  /** True when populated from a WhatsApp sync. */
  synced?: boolean;
  /** «Apartado»: campaigns never post here. */
  excluded?: boolean;
  /** GROUP_CATEGORIES id. */
  category?: string | null;
  /** Its rules ask for a price / a photo in every post. */
  requiresPrice?: boolean;
  requiresImage?: boolean;
  /** Its rules ban ads; only admins can write. */
  forbidsAds?: boolean;
  onlyAdmins?: boolean;
  /** The brand's number is an admin of the group (can write while it is closed). */
  meAdmin?: boolean;
  /** Last time the group was seen open (only admins = off). */
  lastOpenAt?: string | null;
  /** Usual closed window learned from when the group opens and closes. */
  lockWindow?: { from: string; until: string; nights: number; seen: number } | null;
  /** Campaigns may mention every member here («@todos»). */
  mentionAll?: boolean;
  /** Last time a campaign mentioned everyone here. */
  mentionAllAt?: string | null;
  /** Country set by the user (null → detected). */
  country?: string | null;
  /** Country in use (set or detected) and how it was found. */
  detectedCountry?: string | null;
  countrySource?: "manual" | "nombre" | "creador" | null;
  /** Creator's WhatsApp id (read on sync). */
  ownerJid?: string | null;
  rulesCheckedAt?: string | null;
  /** Last campaign send to this group (any result) and whether it went out. */
  lastSentAt?: string | null;
  lastSendOk?: boolean | null;
  /** Nobody wrote in it for 30 days (WhatsApp/Telegram groups seen by the connected session). */
  inactive?: boolean;
  /** Own sending hours «HH:MM» (brand zone); unset = the brand's hours. */
  sendFrom?: string | null;
  sendUntil?: string | null;
  /** Most campaign messages per day; unset = the brand's limit. */
  maxPerDay?: number | null;
}

/** Group fields the user edits to decide where campaigns go. */
export interface GroupPostingSettings {
  excluded?: boolean;
  category?: string | null;
  requiresPrice?: boolean;
  requiresImage?: boolean;
  forbidsAds?: boolean;
  country?: string | null;
}

/** Result of reading a group's rules. */
export interface GroupRulesCheck {
  group: Group;
  /** Plain-language findings. */
  notes: string[];
  /** Where the rules came from: WhatsApp now, or the saved description. */
  source: "whatsapp" | "guardado";
  /** Campaigns can post here (not apartado, rules allow it). */
  canPost: boolean;
}

/** Brand links appended to group messages. */
/** A product or service in the brand's Tienda. */
export interface Product {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  /** currency → amount text, e.g. { VES: "350", USD: "10" }. */
  prices: Record<string, string>;
  images: CampaignAttachment[];
  sku: string | null;
  stock: number | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BrandLinks {
  socialLinks: { label: string; url: string }[];
  website: string | null;
}

export interface SegmentRule {
  field: SegmentField;
  operator: SegmentOperator;
  /** Comparison value; ignored by valueless operators (is_set / is_empty). */
  value: string;
}

export interface Segment {
  id: string;
  name: string;
  /** Live count of contacts matching this segment's rules. */
  count: number;
  color: string;
  /** How the rules combine: match all (AND) or any (OR). Defaults to "all". */
  match: SegmentMatch;
  rules: SegmentRule[];
}

/** Result of evaluating a segment's rules against the contact base. */
export interface SegmentPreview {
  count: number;
  /** A capped sample of matching contacts, for the rule-builder preview. */
  sample: Contact[];
}

// ── Lead-capture forms (opt-in) ──────────────────────────────────────────────

/** A field a capture form collects, mapped to a Contact attribute. */
export interface FormField {
  key: FormFieldKey;
  label: string;
  required: boolean;
}

/** A public lead-capture form that turns a submission into a Contact. */
export interface Form {
  id: string;
  name: string;
  fields: FormField[];
  /** Tags applied to contacts created via this form. */
  tags: string[];
  /** CRM stage assigned to new contacts. */
  stage: ContactStage;
  submitLabel: string;
  successMessage: string;
  redirectUrl?: string;
  /** Lifetime view + submission counters (for the conversion rate). */
  views: number;
  submissions: number;
  createdAt: string;
}

/** The public-safe subset used to render an embeddable form (no tags/stage). */
export interface PublicForm {
  id: string;
  name: string;
  fields: FormField[];
  submitLabel: string;
}

/** Outcome of a public form submission. */
export interface FormSubmitResult {
  ok: boolean;
  successMessage: string;
  redirectUrl?: string;
}

// ── Affiliate program ────────────────────────────────────────────────────────

/** A referral partner with a unique code, commission rate and live stats. */
export interface Affiliate {
  id: string;
  name: string;
  email: string;
  /** Unique referral code used in the /r/:code link. */
  code: string;
  /** Commission percentage (0–100) applied to each conversion amount. */
  commissionPct: number;
  /** Where the referral link redirects (defaults to the app when unset). */
  destinationUrl?: string;
  status: "active" | "paused";
  clicks: number;
  conversions: number;
  /** Accrued commission (sum of amount × commissionPct). */
  earnings: number;
  createdAt: string;
}

/** One tracked referral event (a click on the link or a recorded conversion). */
export interface AffiliateEvent {
  id: string;
  type: "click" | "conversion";
  /** Sale amount, for conversion events. */
  amount?: number;
  /** Commission credited, for conversion events. */
  commission?: number;
  createdAt: string;
}

// ── Sequences / autoresponders (drip) ───────────────────────────────────────

/** One step of a drip sequence: sent `delayDays` after the previous step. */
export interface SequenceStep {
  id: string;
  /** Days to wait after the previous step (step 0 = after enrollment). */
  delayDays: number;
  channel: SequenceChannel;
  subject?: string;
  body: string;
}

export interface Sequence {
  id: string;
  name: string;
  status: "active" | "paused";
  steps: SequenceStep[];
  /** Count of currently-active enrollments. */
  enrolled: number;
  createdAt: string;
}

/** A contact's progress through a sequence. */
export interface SequenceEnrollment {
  id: string;
  contactId: string;
  contactName: string;
  stepIndex: number;
  /** "opted_out": the contact asked to stop (BAJA/STOP or manual); never resumes. */
  status: "active" | "completed" | "cancelled" | "opted_out";
  nextRunAt?: string;
  createdAt: string;
}

/** A computed schedule row for the sequence preview (offset from enrollment). */
export interface SequencePreviewStep {
  index: number;
  channel: SequenceChannel;
  offsetDays: number;
  body: string;
}

/** Result of enrolling contacts into a sequence. */
export interface SequenceEnrollResult {
  enrolled: number;
  skipped: number;
  /** Of the skipped, how many were opted out (never enrolled). */
  optedOut?: number;
}

// ── Funnels (multi-step opt-in → sales → thank-you) ──────────────────────────

/** One page/step of a funnel. Opt-in steps embed a form; others show content. */
export interface FunnelPage {
  id: string;
  name: string;
  type: FunnelStepType;
  /** For opt-in steps: the form to embed (id). */
  formId?: string;
  headline?: string;
  body?: string;
  ctaLabel?: string;
  /** Per-step visit counter (approximate; for the funnel report). */
  views: number;
}

export interface Funnel {
  id: string;
  name: string;
  steps: FunnelPage[];
  createdAt: string;
}

/** Public render payload for a single funnel step (no analytics leaked). */
export interface PublicFunnelStep {
  funnelId: string;
  index: number;
  total: number;
  name: string;
  type: FunnelStepType;
  formId?: string;
  headline?: string;
  body?: string;
  ctaLabel?: string;
  /** Next step index, or null when this is the last step. */
  nextIndex: number | null;
}

export interface MediaAsset {
  id: string;
  type: MediaType;
  title: string;
  folderId: string;
  tag?: string;
  url?: string;
  hue?: number;
}

/** A file saved on the app's own server (no Cloudinary). */
export interface StoredFile {
  /** Public URL (https in production so WhatsApp/Meta can fetch it). */
  url: string;
  kind: "image" | "video" | "document";
  mime: string;
  filename: string;
  size: number;
}

export interface UploadFileResult {
  file: StoredFile;
  /** The Biblioteca entry, when the upload was also saved there. */
  asset: MediaAsset | null;
}

export interface MediaFolder {
  id: string;
  label: string;
  count: number;
}

export interface Template {
  id: string;
  name: string;
  category: string;
  body: string;
  uses: number;
}

/** Summary of a CSV template import: created, skipped (duplicate name), errors. */
export interface TemplateImportResult {
  created: number;
  skipped: number;
  errors: string[];
}

/** Summary of a CSV campaign import (incl. recipient groups by name). */
export interface CampaignImportResult {
  created: number;
  skipped: number;
  errors: string[];
}

export interface AutomationNode {
  id: string;
  type: AutomationNodeType;
  label: string;
  /** Canvas position for the visual editor (optional for legacy flows). */
  x?: number;
  y?: number;
  /** Per-node settings: trigger event, action kind + params, wait, condition. */
  config?: Record<string, unknown>;
}

/** Directed connection between two nodes in the flow graph. */
export interface AutomationEdge {
  id: string;
  from: string; // source node id
  to: string; // target node id
  /** For edges leaving a condition node: which branch this edge represents. */
  branch?: "true" | "false";
}

/** One step of an automation execution/test trace. */
export interface AutomationTraceStep {
  nodeId: string;
  type: AutomationNodeType;
  label: string;
  /** For condition nodes: which branch the evaluation took. */
  decision?: "true" | "false";
  /** Human-readable description of what happened (or would happen, in a test). */
  note: string;
}

/** Result of a workflow test-run (dry-run): the ordered execution trace. */
export interface AutomationTestResult {
  steps: AutomationTraceStep[];
  /** Set when the graph couldn't be executed (e.g. no trigger). */
  error?: string;
}

/** One real execution of a flow for one contact (not a test). */
export interface AutomationRun {
  id: string;
  /** "message" = incoming message; "resume" = continued after a wait step. */
  /** "inactive" = the contact went N days without writing; "birthday" = it is their birthday. */
  trigger: "message" | "resume" | "inactive" | "birthday";
  contactHandle: string;
  contactName?: string;
  /** ok: did something · skipped: nothing to do · waiting: paused on a wait · error: failed. */
  status: "ok" | "skipped" | "waiting" | "error";
  steps: AutomationTraceStep[];
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface Automation {
  id: string;
  name: string;
  status: "activo" | "pausado";
  runs: number;
  description: string;
  nodes: AutomationNode[];
  /** Connections between nodes (optional; older flows are node-only). */
  edges?: AutomationEdge[];
  /** Optional n8n webhook (absolute URL or path) triggered when the flow runs. */
  webhookUrl?: string;
  /** Contacts currently paused on a "wait" step of this flow. */
  waiting?: number;
}

export interface CalendarEvent {
  id: string;
  date: string;
  channel: ChannelId;
  title: string;
  campaignId?: string;
}

/** A single credential field the user can fill in-app (no server env edit). */
export interface IntegrationField {
  key: string;
  label: string;
  type?: "text" | "password";
  placeholder?: string;
  help?: string;
}

export interface Integration {
  id: string;
  name: string;
  category: string;
  connected: boolean;
  description: string;
  hue?: number;
  /** Module where this integration is configured (deep-link target). */
  module?: ModuleId;
  /** Short hint on how to enable it (e.g. which env var / OAuth flow). */
  setupHint?: string;
  /** Credential provider id (when the key/token can be entered in-app). */
  provider?: string;
  /** Fields to render in the in-app "Configurar" dialog (when `provider` set). */
  fields?: IntegrationField[];
  /** Where to obtain the API key/token (shown in the "Configurar" dialog). */
  helpText?: string;
  /** Link to the platform where the key is created (opens in a new tab). */
  helpUrl?: string;
}

export interface Conversation {
  id: string;
  channel: ChannelId;
  contactName: string;
  contactInitials: string;
  /** Recipient address for outbound delivery (WhatsApp phone / Telegram chat id). */
  contactHandle?: string;
  preview: string;
  unread: number;
  lastMessageAt: string;
  assignee?: string;
  /** Triage labels. */
  labels?: string[];
  resolved: boolean;
  /** Open chat whose last message is from the contact: when that message arrived (nobody has answered yet). */
  waitingSince?: string;
  /** Minutes from the contact's first message to the team's first answer (null = not answered yet). */
  firstReplyMins?: number | null;
  /** True when contactName is the name saved in the brand's own WhatsApp. */
  savedName?: boolean;
}

/** What the panel polls to ring when a chat message arrives. */
export interface InboxPulse {
  /** Unread messages in all chats of the brand. */
  unread: number;
  /** Newest message a contact sent. */
  latest: { id: string; conversationId: string; contactName: string; channel: ChannelId; text: string; at: string } | null;
}

/** Kind of attachment in a chat message. */
export type ChatMediaKind = "image" | "video" | "audio" | "voice" | "sticker" | "document";

/** Attachment of a chat message (photo, video, audio, voice note, sticker or document). */
export interface ChatMedia {
  kind: ChatMediaKind;
  mime: string;
  /** Bytes. */
  size: number;
  /** File name (documents). */
  name?: string;
  /** Length of audio/video in seconds. */
  seconds?: number;
  /** Private link valid for a few hours, only for members of the brand; absent while not downloaded. */
  url?: string;
  /** Why the file is not available (too big, expired on WhatsApp…). */
  unavailable?: string;
}

export interface Message {
  id: string;
  conversationId: string;
  /** "note" = internal team note: shown only in the panel, never sent to the contact. */
  direction: "in" | "out" | "note";
  text: string;
  at: string;
  /** Team member who wrote the note (email). */
  author?: string;
  /** Photo, audio, video or document attached to the message. */
  media?: ChatMedia;
}

/** Inbox saved reply. {{nombre}}, {{nombre_completo}}, {{saludo}}, {{fecha}} and {{nombre_marca}} are filled in the chat. */
export interface QuickReply {
  id: string;
  title: string;
  text: string;
}

/** «Confirmar» / «No enviar» on the notice before a scheduled send. */
export interface NotificationAction {
  type: "campaign-confirm";
  campaignId: string;
  slot: string;
  state: "pending" | "confirmed" | "skipped";
  /** Who answered, when answered. */
  by?: string;
}

export interface Notification {
  id: string;
  type: "info" | "success" | "warning" | "error";
  title: string;
  meta?: string;
  /** True when addressed to the current member only (e.g. a task assignment). */
  personal?: boolean;
  /** Buttons the notice offers (a campaign about to be sent). */
  actions?: NotificationAction | null;
  read: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  action: string;
  target?: string;
  createdAt: string;
}

/** Whether a metric covers the selected period or the workspace's whole history. */
export type MetricScope = "period" | "all-time";

/** Where an analytics number comes from, so the panel never shows an unexplained figure. */
export interface MetricSource {
  /** The workspace data it is read from, in plain words (e.g. "Contactos del CRM"). */
  source: string;
  scope: MetricScope;
  /** How it is calculated, in one sentence. */
  method: string;
}

export interface KpiMetric {
  label: string;
  value: string;
  delta?: string;
  deltaTrend?: "up" | "down";
  source?: MetricSource;
}

export interface FunnelStep {
  label: string;
  value: string;
  pct: number;
  accent: string;
  source?: MetricSource;
}

export interface PlatformShare {
  channel: ChannelId;
  pct: string;
  /** Absolute count in the selected period (optional; older callers omit it). */
  count?: number;
}

/** One daily bucket of activity across the workspace, for time-series charts. */
export interface AnalyticsPoint {
  /** ISO date (YYYY-MM-DD), start of the day. */
  date: string;
  posts: number;
  contacts: number;
  conversations: number;
  messages: number;
}

/** The window a snapshot was computed over. */
export interface AnalyticsRange {
  days: number;
  from: string;
  to: string;
  /** Start of the preceding window of equal length that KPI deltas compare against. */
  compareFrom?: string;
}

/** Provenance of each chart block in a snapshot. */
export interface AnalyticsSources {
  series: MetricSource;
  platforms: MetricSource;
  funnel: MetricSource;
  heatmap: MetricSource;
  topCampaigns: MetricSource;
  leadSources?: MetricSource;
}

/** New contacts in the period grouped by first-touch source. */
export interface LeadSourceCount {
  /** LeadAttribution.source, or null for contacts created outside forms/funnels. */
  source: string | null;
  count: number;
}

export interface AnalyticsSnapshot {
  kpis: KpiMetric[];
  funnel: FunnelStep[];
  platforms: PlatformShare[];
  heatmap: number[][];
  topCampaigns: Campaign[];
  /** Period the snapshot covers (optional for backward compatibility). */
  range?: AnalyticsRange;
  /** Daily activity buckets over the period, oldest → newest. */
  series?: AnalyticsPoint[];
  /** Derived conversion / engagement rates (reuses the FunnelStep shape). */
  conversion?: FunnelStep[];
  /** When the server computed these numbers (ISO). They are live aggregates, not a cache. */
  generatedAt?: string;
  sources?: AnalyticsSources;
  leadSources?: LeadSourceCount[];
}

/** One activity count of a weekly report, next to the week before. */
export interface WeeklyReportMetric {
  key: string;
  label: string;
  value: number;
  previous: number;
  /** How it is counted, in plain words. */
  source: string;
}

/** Something that needs someone, with up to a few examples. */
export interface WeeklyReportAttention {
  key: string;
  label: string;
  count: number;
  /** Workspace section that resolves it (e.g. "tareas", "inbox"). */
  section: string;
  items: { id: string; label: string; meta?: string }[];
}

/**
 * The workspace's summary of one closed week (Monday 00:00 → Monday 00:00
 * UTC). Activity counts are frozen when the report is generated; the
 * "attention" list is the state at that moment.
 */
export interface WeeklyReport {
  id: string;
  /** Monday the week starts on, YYYY-MM-DD (UTC). */
  weekStart: string;
  /** Sunday the week ends on, YYYY-MM-DD (UTC). */
  weekEnd: string;
  generatedAt: string;
  metrics: WeeklyReportMetric[];
  leadSources: LeadSourceCount[];
  attention: WeeklyReportAttention[];
  /** Payments confirmed in the week, per currency (absent in reports made before it existed). */
  payments?: WeeklyReportPayments[];
  /** Zone the week was cut in (IANA id). Absent in older reports, which used UTC. */
  timeZone?: string;
  /** What the Inbox received and how much of it came from the panel (absent in older reports). */
  inbox?: WeeklyReportInbox;
}

/**
 * The week's new Inbox conversations and what brought them. "From the panel"
 * means it started within 48 h after a campaign message or publication went
 * out, or came from a contact that signed up through a form or funnel.
 */
export interface WeeklyReportInbox {
  conversations: number;
  previousConversations: number;
  messagesIn: number;
  /** New conversations that got an answer (team, AI or automation). */
  answered: number;
  /** Median minutes from the first customer message to the first answer; null with none answered. */
  medianReplyMinutes: number | null;
  /** Started within 48 h after a campaign send that the channel confirmed. */
  afterCampaign: number;
  /** From contacts that arrived through a form or funnel. */
  fromForms: number;
  /** Either of the two above, each conversation counted once. */
  fromPanel: number;
  previousFromPanel: number;
  byChannel: { channel: string; count: number }[];
}

/** Per-brand settings of the weekly report. */
export interface WeeklyReportSettings {
  /** IANA zone; weeks run Monday 00:00 → Monday 00:00 in it. */
  timeZone: string;
}

/** Money confirmed as received («Pagado») in one currency, next to the week before. */
export interface WeeklyReportPayments {
  currency: PaymentCurrency;
  amount: number;
  count: number;
  previousAmount: number;
  previousCount: number;
}

/** A row of the report history. */
export interface WeeklyReportSummary {
  id: string;
  weekStart: string;
  weekEnd: string;
  generatedAt: string;
}

/** A way a brand gets paid, with the details its customers need. */
export interface PaymentMethod {
  id: string;
  kind: PaymentMethodKind;
  /** Name shown to customers ("Nequi Ana", "Binance"). */
  label: string;
  currency: PaymentCurrency;
  /** Values for the catalog fields of its kind (phone, account, address…). */
  details: Record<string, string>;
  /** Extra notes for the customer. */
  instructions?: string;
  active: boolean;
  createdAt: string;
}

/** A charge to a customer, confirmed by hand once the money is seen. */
export interface PaymentRequest {
  id: string;
  concept: string;
  amount: number;
  currency: PaymentCurrency;
  status: PaymentStatus;
  contactId?: string;
  contactName?: string;
  /** Method the customer used (once known). */
  methodId?: string;
  methodLabel?: string;
  /** Transaction reference the customer gave. */
  reference?: string;
  note?: string;
  /** Why it was rejected. */
  rejectReason?: string;
  dueAt?: string;
  paidAt?: string;
  /** Email of who confirmed it. */
  verifiedBy?: string;
  /** Set when a customer paid a plan from the panel (billing brand only). */
  plan?: PaymentPlanDetails;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** What a customer sent with a plan payment: who paid, how much in Bs, receipt. */
export interface PaymentPlanDetails {
  /** Brand the plan is for. */
  forWorkspace: string;
  planId?: SalesPlanId;
  /** Payer details (keys from planPayerFields). */
  payer: Record<string, string>;
  hasReceipt: boolean;
  localAmount?: number;
  localCurrency?: string;
  rate?: number;
}

/** Whether a plan payment can reach the operator's WhatsApp, and why not. */
export interface WhatsappAlertStatus {
  /** Number the alert goes to (NV_ADMIN_WHATSAPP), or null when not set. */
  to: string | null;
  /** Brand whose WhatsApp sends it (NV_BILLING_WORKSPACE), or "" when not set. */
  billingWorkspace: string;
  /** That brand has a WhatsApp connected right now. */
  connected: boolean;
  /** Number connected in that brand (the sender). */
  from: string | null;
  /** Everything is in place to send. */
  ready: boolean;
  /** What is missing or wrong, in plain words (null when ready and fine). */
  problem: string | null;
}

/** A team to-do on the workspace task board. */
export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  /** Email of the workspace member it is assigned to. */
  assignee?: string;
  dueAt?: string;
  /** Order within its column (ascending). */
  position: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  /** CRM contact the task is about. */
  contactId?: string;
  /** That contact's name, resolved by the API for display. */
  contactName?: string;
}

// ── Campaign Builder (visual creative editor) ────────────────────────────────

/** Canvas aspect presets for a design. */
export type DesignFormat = "square" | "portrait" | "story" | "landscape";

export type DesignLayerType = "text" | "rect" | "button" | "image";

/**
 * A single positioned layer on the design canvas. Coordinates and sizes are in
 * canvas units (the format's pixel space), so a design renders identically at
 * any display scale.
 */
export interface DesignLayer {
  id: string;
  type: DesignLayerType;
  x: number;
  y: number;
  w: number;
  h: number;
  // Text / button label
  text?: string;
  fontSize?: number;
  color?: string;
  align?: "left" | "center" | "right";
  weight?: number;
  // Box / button background
  fill?: string;
  radius?: number;
  // Image
  src?: string;
}

export interface Design {
  id: string;
  name: string;
  format: DesignFormat;
  layers: DesignLayer[];
  updatedAt?: string;
}

/** A CRM activity note logged against a contact. */
export interface ContactNote {
  id: string;
  contactId: string;
  body: string;
  author: string;
  createdAt: string;
}

// ── Onboarding (guided first-value checklist) ────────────────────────────────

/** The steps a new workspace completes on the way to its first published post. */
export type OnboardingStepKey = "connect" | "audience" | "content" | "publish";

/** One checklist step with its data-derived completion state. */
export interface OnboardingStep {
  key: OnboardingStepKey;
  done: boolean;
}

/**
 * A workspace's onboarding progress. Step completion is derived from real
 * workspace data (a connection exists, contacts exist, a post was published…);
 * `dismissed` is the current user's choice to hide the checklist.
 */
export interface OnboardingStatus {
  steps: OnboardingStep[];
  completed: number;
  total: number;
  allDone: boolean;
  dismissed: boolean;
}

// ── Feedback (in-app) ────────────────────────────────────────────────────────

/** What kind of feedback the user is sending. */
export type FeedbackType = "idea" | "bug" | "question" | "other";

export const FEEDBACK_TYPES: FeedbackType[] = ["idea", "bug", "question", "other"];

/** A feedback submission from a workspace member. */
export interface Feedback {
  id: string;
  type: FeedbackType;
  /** Optional 1–5 satisfaction score. */
  rating?: number;
  message: string;
  author: string;
  createdAt: string;
}

// ── System status (health) ───────────────────────────────────────────────────

export type StatusLevel = "operational" | "degraded" | "down" | "unknown";

/** Health of a single platform component. */
export interface StatusComponent {
  key: string;
  name: string;
  status: StatusLevel;
  detail?: string;
}

/** Overall platform status, aggregated from its components. */
export interface SystemStatus {
  overall: StatusLevel;
  components: StatusComponent[];
  timestamp: string;
}

// ── Changelog (per-user "unseen" state) ──────────────────────────────────────

/**
 * The current user's changelog state. `unseenCount` is how many published
 * entries are newer than `lastSeenAt` (null = the user has never opened it).
 */
export interface ChangelogStatus {
  lastSeenAt: string | null;
  unseenCount: number;
}

/**
 * Access of a customer-created brand: a free trial, then paid time.
 * "unlimited" = built-in or operator brand, never locked.
 */
export interface WorkspaceAccess {
  state: "unlimited" | "trial" | "active" | "expired";
  trialEndsAt?: string;
  paidUntil?: string;
}

/** What the brand pays and where, set by the operator (env), shown after the trial. */
export interface AccessPlan {
  price: number;
  currency: PaymentCurrency;
  days: number;
}

/** One plan the brand can pay for, with the operator's price. */
export interface AccessPlanOption extends AccessPlan {
  id: SalesPlanId;
}

/** The brand's own last plan payment, as the customer sees it. */
export interface AccessPayment {
  id: string;
  /** Plan this payment is for (older payments: none = Pro). */
  planId?: SalesPlanId;
  status: PaymentStatus;
  amount: number;
  currency: PaymentCurrency;
  methodLabel?: string;
  reference?: string;
  rejectReason?: string;
  /** What was paid in the method's own money (e.g. bolívares), when it differs. */
  localAmount?: number;
  localCurrency?: string;
  createdAt: string;
}

/** USDT price in bolívares used to quote Venezuelan methods. */
export interface UsdtRate {
  /** Bolívares per USDT. */
  rate: number;
  /** "binance" = median of Binance P2P offers; "manual" = set by the operator. */
  source: "binance" | "manual";
  at: string;
}

/**
 * The brand's trial / paid state plus how to pay. `methods` is empty when the
 * operator has not set a billing brand with active payment methods yet.
 */
export interface AccessOverview extends WorkspaceAccess {
  /** Price of Pro (kept for older panels). */
  plan: AccessPlan;
  /** Every plan with its price, cheapest first. */
  plans: AccessPlanOption[];
  /** Plan in force: the paid one, or Pro while on the trial. Absent when unlimited. */
  planId?: SalesPlanId;
  methods: PaymentMethod[];
  payment?: AccessPayment;
  /** Today's USDT rate in bolívares (absent when it couldn't be fetched). */
  vesRate?: UsdtRate;
  /** The trial's one campaign send was already used. */
  trialSendUsed?: boolean;
  /** No trial: this device or account already had one. */
  trialDenied?: boolean;
}

export interface AccessPaymentInput {
  /** Plan being paid for (default Pro). */
  planId?: SalesPlanId;
  methodId: string;
  reference: string;
  /** Payer details (see planPayerFields). */
  payer: Record<string, string>;
  /** Photo or PDF of the payment. */
  receipt: File;
}

/** A plan payment waiting for (or past) the operator's approval. */
export interface PlanPaymentReview {
  id: string;
  forWorkspace: string;
  planId?: SalesPlanId;
  status: PaymentStatus;
  amount: number;
  currency: PaymentCurrency;
  localAmount?: number;
  localCurrency?: string;
  rate?: number;
  methodLabel?: string;
  reference?: string;
  payer: Record<string, string>;
  hasReceipt: boolean;
  rejectReason?: string;
  createdBy: string;
  createdAt: string;
}

/** One brand on a trial or paid plan, for the platform admin. */
export interface AdminAccessRow extends WorkspaceAccess {
  workspaceSlug: string;
  createdAt: string;
  /** Plan in force (Pro during the trial). */
  planId?: SalesPlanId;
}

/** Example records older versions loaded into new brands, still present. */
export interface SampleDataSummary {
  present: boolean;
  counts: {
    contacts: number;
    segments: number;
    forms: number;
    funnels: number;
    sequences: number;
    affiliates: number;
    automations: number;
  };
}

/** The signed-in user's own account (profile page). */
export interface UserProfile {
  id: string;
  email: string;
  name: string;
  createdAt: string | null;
  emailVerified: boolean;
}

/** A Facebook Page a Meta token manages, with its linked Instagram professional account. */
export interface MetaPage {
  id: string;
  name: string;
  category?: string;
  instagram: { id: string; username: string | null } | null;
}

/** Whether «Continuar con Facebook» is available and what is connected. */
export interface MetaConnectStatus {
  /** META_APP_ID and META_APP_SECRET are set on the server. */
  oauth: boolean;
  facebook: { id: string } | null;
  instagram: { id: string } | null;
}

/** Live answer from Meta for the saved connections. */
export interface MetaCheck {
  facebook: { ok: boolean; name?: string; error?: string };
  instagram: { ok: boolean; name?: string; error?: string };
}

/** A user as the super-admin «Usuarios» panel shows them. */
export interface AdminLoginUser {
  id: string;
  email: string;
  name: string;
  /** The shared «Ver demo» account. */
  demo: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  /** Last time the panel renewed their session (they had it open). */
  lastSeenAt: string | null;
  loginCount: number;
  emailVerified: boolean;
  workspaces: string[];
}

/** One sign-in, newest first. */
export interface AdminLoginEvent {
  id: string;
  at: string;
  /** "password", "register" or "demo". */
  method: string;
  email: string;
  name: string;
  ip: string | null;
  /** "Chrome · Windows". */
  device: string;
}

export interface AdminLogins {
  users: AdminLoginUser[];
  events: AdminLoginEvent[];
}

/** One visit to the panel (a browser tab), newest first. */
export interface AdminPanelSession {
  id: string;
  userId: string;
  email: string;
  name: string;
  /** The shared «Ver demo» account. */
  demo: boolean;
  /** "Chrome · Windows". */
  device: string;
  deviceKind: "movil" | "tablet" | "computadora";
  ip: string | null;
  workspaceSlug: string | null;
  lastPath: string | null;
  pageViews: number;
  /** Pages seen per section key ("campanas", "inbox", …). */
  sections: Record<string, number>;
  startedAt: string;
  lastAt: string;
}

/** What the panel tab reports about itself. */
export interface PanelPing {
  /** Random id of this browser tab's visit (8–40 letters, digits, - or _). */
  sessionId: string;
  /** Current route, e.g. "/w/mi-marca/campanas". */
  path: string;
}

/** Panel usage over the chosen period (super-admin «Usuarios y actividad»). */
export interface AdminActivity {
  since: string;
  sessions: AdminPanelSession[];
  /** Wrong password tries on real accounts in the period. */
  failedLogins: number;
}

/** «NV Publicador»: the networks the free-tools n8n flows publish to. */
export type PublisherNetwork = "facebook" | "instagram" | "tiktok";

/**
 * propuesta → waiting for the brand; aprobada → n8n is publishing;
 * descartada / vencida (nobody answered in time) → not published;
 * publicada / parcial / fallida → n8n reported the networks' results.
 */
export type PublisherStatus =
  | "propuesta"
  | "aprobada"
  | "descartada"
  | "vencida"
  | "publicada"
  | "parcial"
  | "fallida";

export interface PublisherResult {
  ok: boolean;
  link: string | null;
  error: string | null;
  at: string;
}

export interface PublisherItem {
  id: string;
  /** «facebook-instagram» or «tiktok» (which n8n flow sent it). */
  flow: string;
  name: string;
  url: string;
  text: string;
  report: string | null;
  imageUrl: string | null;
  networks: PublisherNetwork[];
  status: PublisherStatus;
  results: Partial<Record<PublisherNetwork, PublisherResult>>;
  decidedBy: string | null;
  decidedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Whether n8n can talk to the panel, and since when. */
export interface PublisherSetup {
  hasKey: boolean;
  /** Last 4 characters of the key. */
  keyHint: string | null;
  keyCreatedAt: string | null;
  lastUsedAt: string | null;
}
