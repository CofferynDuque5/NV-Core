import type {
  Product,
  PublisherItem,
  PublisherSetup,
  AccessOverview,
  SampleDataSummary,
  BrandLinks,
  GroupPostingSettings,
  GroupRulesCheck,
  AccessPaymentInput,
  AdminAccessRow,
  AdminLogins,
  AdminActivity,
  PanelPing,
  PlanPaymentReview,
  WhatsappAlertStatus,
  UsdtRate,
  WorkspaceAccess,
  AnalyticsSnapshot,
  Task,
  WeeklyReport,
  WeeklyReportSettings,
  PaymentMethod,
  PaymentRequest,
  WeeklyReportSummary,
  Automation,
  AutomationRun,
  AutomationTestResult,
  Campaign,
  CampaignImportResult,
  CampaignItem,
  CalendarEvent,
  Connection,
  Contact,
  QuickReply,
  ContactNote,
  ContactImportResult,
  Conversation,
  Design,
  DesignFormat,
  DesignLayer,
  Group,
  Integration,
  ChangelogStatus,
  Affiliate,
  AffiliateEvent,
  Feedback,
  Form,
  Funnel,
  Sequence,
  SequenceEnrollment,
  SequenceEnrollResult,
  SequencePreviewStep,
  MediaAsset,
  MediaFolder,
  UploadFileResult,
  Message,
  Notification,
  OnboardingStatus,
  SystemStatus,
  Post,
  RoleDefinition,
  Segment,
  SegmentPreview,
  SendLogEntry,
  Template,
  TemplateImportResult,
  TeamMember,
  AuditLogEntry,
  Workspace,
  MetaCheck,
  MetaConnectStatus,
  MetaPage,
  InboxPulse,
} from "../entities";
import type { ChannelId, ContactStage, Role, WorkspaceKind } from "../enums";
import type { PlanId, PlanLimits } from "../config/plans";
import type { DayActivity } from "../config/activity";
import type { ContactFieldDef } from "../config/contact-fields";
import type { SendSettings } from "../config/send-hours";

/** Server-side query for the contacts list (search + stage + pagination). */
export interface ContactListQuery {
  /** Free-text search across name/company/email/phone/tags. */
  q?: string;
  stage?: ContactStage;
  /** Only contacts in this saved segment. */
  segment?: string;
  page?: number;
  pageSize?: number;
}

/**
 * Service contracts.
 *
 * These interfaces are the boundary between the UI and any future backend.
 * Phase 1 ships `emptyAdapters` (return nothing → empty states). Phase 2
 * swaps in HTTP adapters that call the NestJS API. The UI never changes.
 *
 * Every read is scoped by `workspaceId` to enforce multi-tenancy from day one.
 */

export interface ListResult<T> {
  items: T[];
  total: number;
}

// ── Mutation inputs ─────────────────────────────────────────────────────────

export interface CreateContactInput {
  name: string;
  phone?: string;
  email?: string;
  company?: string;
  tags?: string[];
  stage?: Contact["stage"];
  /** «15/03/1990», «15/03» or «1990-03-15»; empty clears it. */
  birthday?: string;
  /** Custom field values by key; an empty value clears that field. */
  custom?: Record<string, string>;
}
export type UpdateContactInput = Partial<CreateContactInput>;

export interface CreateFeedbackInput {
  type: Feedback["type"];
  rating?: number;
  message: string;
}

export interface CreateCampaignInput {
  name: string;
  status?: Campaign["status"];
  channels?: Campaign["channels"];
  progress?: number;
  nextRunAt?: string;
  accent?: string;
  message?: string;
  scheduleType?: "once" | "daily" | "weekly";
  scheduleAt?: string;
  scheduleTimes?: string[];
  scheduleDays?: number[];
  /** "YYYY-MM-DD"; null clears it. */
  startDate?: string | null;
  endDate?: string | null;
  attachments?: Campaign["attachments"];
  socialFormat?: string;
  postToWaStatus?: boolean;
  rotateAttachments?: boolean;
  targetGroups?: string[];
  /** currency → amount for {{precio}}. */
  prices?: Record<string, string>;
  category?: string | null;
  addFooter?: boolean;
  /** WhatsApp numbers that send (empty = all the brand's numbers). */
  waLines?: number[];
  /** Telegram accounts that send (empty = all). */
  tgLines?: number[];
  /** One extra message per product, each with its own text and image. */
  items?: CampaignItem[];
  /** Batches: after N groups pause M minutes; null = default pacing. */
  batchSize?: number | null;
  batchPauseMin?: number | null;
}
export type UpdateCampaignInput = Partial<CreateCampaignInput>;

export interface CreateSegmentInput {
  name: string;
  color?: string;
  match?: Segment["match"];
  rules?: Segment["rules"];
}
export type UpdateSegmentInput = Partial<CreateSegmentInput>;

export interface CreateGroupInput {
  name: string;
  channel?: Group["channel"];
  kind?: Group["kind"];
  description?: string;
  tags?: string[];
  members?: number;
  /** Destination id: WhatsApp JID or Telegram chat_id/@channel (e.g. "-1001234567890"). */
  remoteJid?: string;
}

export type UpdateGroupInput = Partial<Pick<CreateGroupInput, "name" | "tags" | "description">> &
  GroupPostingSettings & {
    /** «HH:MM»; null on both = the brand's hours. */
    sendFrom?: string | null;
    sendUntil?: string | null;
    maxPerDay?: number | null;
  };

export interface CreateTemplateInput {
  name: string;
  body: string;
  category?: string;
}

export type UpdateTemplateInput = Partial<CreateTemplateInput>;

export interface UpsertConnectionInput {
  channel: Connection["channel"];
  handle: string;
  status?: Connection["status"];
  token?: string;
  expiresAt?: string;
  webhookStatus?: string;
  permissions?: string[];
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  status?: Task["status"];
  priority?: Task["priority"];
  assignee?: string;
  /** ISO date-time. */
  dueAt?: string;
  contactId?: string;
}

/** Partial task update; `null` clears assignee or due date. */
export interface UpdateTaskInput {
  title?: string;
  description?: string;
  status?: Task["status"];
  priority?: Task["priority"];
  assignee?: string | null;
  dueAt?: string | null;
  position?: number;
  /** `null` unlinks the contact. */
  contactId?: string | null;
}

export interface CreateAutomationInput {
  name: string;
  description?: string;
  status?: Automation["status"];
  nodes?: Automation["nodes"];
  edges?: Automation["edges"];
  webhookUrl?: string;
}

/** Partial update of an automation's graph and metadata. */
export interface UpdateAutomationInput {
  name?: string;
  description?: string;
  status?: Automation["status"];
  nodes?: Automation["nodes"];
  edges?: Automation["edges"];
  webhookUrl?: string;
}

export interface RunAutomationResult {
  triggered: boolean;
  runs: number;
}

/** Input for a workflow test-run: a sample context the conditions evaluate against. */
export interface TestAutomationInput {
  context?: Record<string, string>;
}

export interface CreateDesignInput {
  name: string;
  format?: DesignFormat;
  layers?: DesignLayer[];
}

export interface UpdateDesignInput {
  name?: string;
  format?: DesignFormat;
  layers?: DesignLayer[];
}

export interface DesignService {
  list(workspaceId: string): Promise<ListResult<Design>>;
  get(workspaceId: string, id: string): Promise<Design | null>;
  create(workspaceId: string, input: CreateDesignInput): Promise<Design>;
  update(workspaceId: string, id: string, input: UpdateDesignInput): Promise<Design>;
  remove(workspaceId: string, id: string): Promise<void>;
}

export interface CampaignService {
  list(workspaceId: string): Promise<ListResult<Campaign>>;
  get(workspaceId: string, id: string): Promise<Campaign | null>;
  create(workspaceId: string, input: CreateCampaignInput): Promise<Campaign>;
  update(workspaceId: string, id: string, input: UpdateCampaignInput): Promise<Campaign>;
  remove(workspaceId: string, id: string): Promise<void>;
  run(workspaceId: string, id: string): Promise<Campaign | null>;
  pause(workspaceId: string, id: string): Promise<Campaign>;
  /** «Confirmar envío» / «No enviar» on the notice before a scheduled send. */
  decideSend(
    workspaceId: string,
    id: string,
    slot: string,
    decision: "confirm" | "skip",
  ): Promise<{ state: "confirmed" | "skipped" }>;
  resume(workspaceId: string, id: string): Promise<Campaign>;
  logs(workspaceId: string): Promise<SendLogEntry[]>;
  /** What happened since `since` (start of the user's day). */
  activity(workspaceId: string, since: string): Promise<DayActivity>;
  clearLogs(workspaceId: string): Promise<{ deleted: number }>;
  /** Export all campaigns as CSV, incl. recipient groups by name. */
  exportCsv(workspaceId: string): Promise<string>;
  /** Import campaigns from CSV; dedupes by name, resolves recipient groups. */
  importCsv(workspaceId: string, csv: string): Promise<CampaignImportResult>;
  /** Copy as a new draft (message, images, channels, schedule, prices, groups). */
  duplicate(workspaceId: string, id: string): Promise<Campaign>;
  /** Send again only to the groups that failed last time. */
  retryFailed(workspaceId: string, id: string): Promise<{ retried: number }>;
  /** Emergency stop: pause every scheduled or running campaign. */
  pauseAll(workspaceId: string): Promise<{ paused: number }>;
}

export interface CreatePostInput {
  channel: Post["channel"];
  title: string;
  copy?: string;
  hashtags?: string[];
  attachments?: Post["attachments"];
  status?: Post["status"];
  scheduledAt?: string;
  campaignId?: string;
}

/** Partial update — move (reschedule), edit or change status. */
export interface UpdatePostInput {
  channel?: Post["channel"];
  title?: string;
  copy?: string;
  hashtags?: string[];
  status?: Post["status"];
  /** ISO date, or null to unschedule. */
  scheduledAt?: string | null;
  campaignId?: string;
}

export interface DuplicatePostInput {
  /** ISO date for the copy; defaults to the source date. */
  scheduledAt?: string;
}

export interface PostService {
  list(workspaceId: string): Promise<ListResult<Post>>;
  today(workspaceId: string): Promise<Post[]>;
  create(workspaceId: string, input: CreatePostInput): Promise<Post>;
  update(workspaceId: string, id: string, input: UpdatePostInput): Promise<Post>;
  duplicate(workspaceId: string, id: string, input: DuplicatePostInput): Promise<Post>;
  remove(workspaceId: string, id: string): Promise<void>;
}

export interface CalendarService {
  events(workspaceId: string, month: string): Promise<CalendarEvent[]>;
}

export interface ContactService {
  list(workspaceId: string, query?: ContactListQuery): Promise<ListResult<Contact>>;
  create(workspaceId: string, input: CreateContactInput): Promise<Contact>;
  update(workspaceId: string, id: string, input: UpdateContactInput): Promise<Contact>;
  remove(workspaceId: string, id: string): Promise<void>;
  notes(workspaceId: string, contactId: string): Promise<ContactNote[]>;
  addNote(workspaceId: string, contactId: string, body: string): Promise<ContactNote>;
  removeNote(workspaceId: string, contactId: string, noteId: string): Promise<void>;
  /** Opt the contact out of (true) or back into (false) automated messages. */
  setOptOut(workspaceId: string, contactId: string, optedOut: boolean): Promise<Contact>;
  /** Export every contact in the workspace as CSV text. */
  exportCsv(workspaceId: string): Promise<string>;
  /** Bulk-create contacts from CSV; dedupes by email and phone. `dryRun` only previews. */
  importCsv(workspaceId: string, csv: string, opts?: { dryRun?: boolean }): Promise<ContactImportResult>;
  /** Groups of contacts that share a phone or email. */
  duplicates(workspaceId: string): Promise<{ groups: Contact[][] }>;
  /** Merge `mergeIds` into `keepId` (notes, tasks, payments move; the others are deleted). */
  merge(workspaceId: string, keepId: string, mergeIds: string[]): Promise<Contact>;
  /** The brand's custom contact fields. */
  fields(workspaceId: string): Promise<ContactFieldDef[]>;
  saveFields(workspaceId: string, fields: ContactFieldDef[]): Promise<ContactFieldDef[]>;
}

export interface GroupService {
  list(workspaceId: string): Promise<ListResult<Group>>;
  create(workspaceId: string, input: CreateGroupInput): Promise<Group>;
  update(workspaceId: string, id: string, input: UpdateGroupInput): Promise<Group>;
  remove(workspaceId: string, id: string): Promise<void>;
  /** Delete auto-synced (imported) groups; optional channel narrows it. */
  clearSynced(workspaceId: string, channel?: "wa" | "tg"): Promise<{ deleted: number }>;
  /** Read the rules of one group, or of all of them. */
  checkRules(workspaceId: string, id?: string): Promise<GroupRulesCheck[]>;
  /** Keep groups out of every campaign (or bring them back). */
  exclude(workspaceId: string, ids: string[], excluded: boolean): Promise<{ updated: number }>;
  getVars(workspaceId: string, id: string): Promise<Record<string, string>>;
  setVars(
    workspaceId: string,
    id: string,
    vars: Record<string, string>,
  ): Promise<Record<string, string>>;
  /** Brand sending hours and default daily limit per group. */
  sendSettings(workspaceId: string): Promise<SendSettings>;
  saveSendSettings(workspaceId: string, input: SendSettings): Promise<SendSettings>;
}

export interface SocialStatus {
  facebook: boolean;
  instagram: boolean;
}
export interface SocialPublishInput {
  targets: ("facebook" | "instagram")[];
  message?: string;
  attachments?: Campaign["attachments"];
  format?: string;
}
export interface SocialResult {
  target: "facebook" | "instagram";
  ok: boolean;
  id?: string;
  format?: string;
  error?: string;
}
export interface SocialInsights {
  target: string;
  id: string;
  metrics: Record<string, unknown>;
}
export interface SocialService {
  status(workspaceId: string): Promise<SocialStatus>;
  publish(workspaceId: string, input: SocialPublishInput): Promise<{ results: SocialResult[] }>;
  insights(workspaceId: string, target: string, id: string): Promise<SocialInsights>;
}

export interface SegmentService {
  list(workspaceId: string): Promise<ListResult<Segment>>;
  create(workspaceId: string, input: CreateSegmentInput): Promise<Segment>;
  update(workspaceId: string, id: string, input: UpdateSegmentInput): Promise<Segment>;
  remove(workspaceId: string, id: string): Promise<void>;
  /** Evaluate rules against the contact base without persisting a segment. */
  preview(
    workspaceId: string,
    input: { match?: Segment["match"]; rules: Segment["rules"] },
  ): Promise<SegmentPreview>;
  /** CSV of every contact in the segment (same columns as Contactos → Exportar). */
  exportCsv(workspaceId: string, id: string): Promise<string>;
  /** Add and/or remove tags on every contact in the segment. */
  tagAll(workspaceId: string, id: string, input: { add?: string[]; remove?: string[] }): Promise<{ updated: number }>;
}

export interface CreateFormInput {
  name: string;
  fields?: Form["fields"];
  tags?: string[];
  stage?: Form["stage"];
  submitLabel?: string;
  successMessage?: string;
  redirectUrl?: string;
}
export type UpdateFormInput = Partial<CreateFormInput>;

export interface FormService {
  list(workspaceId: string): Promise<ListResult<Form>>;
  create(workspaceId: string, input: CreateFormInput): Promise<Form>;
  update(workspaceId: string, id: string, input: UpdateFormInput): Promise<Form>;
  remove(workspaceId: string, id: string): Promise<void>;
}

export interface CreateFunnelInput {
  name: string;
  steps?: Funnel["steps"];
}
export type UpdateFunnelInput = Partial<CreateFunnelInput>;

export interface FunnelService {
  list(workspaceId: string): Promise<ListResult<Funnel>>;
  create(workspaceId: string, input: CreateFunnelInput): Promise<Funnel>;
  update(workspaceId: string, id: string, input: UpdateFunnelInput): Promise<Funnel>;
  remove(workspaceId: string, id: string): Promise<void>;
}

export interface CreateSequenceInput {
  name: string;
  status?: Sequence["status"];
  steps?: Sequence["steps"];
}
export type UpdateSequenceInput = Partial<CreateSequenceInput>;

export interface CreateAffiliateInput {
  name: string;
  email: string;
  code?: string;
  commissionPct?: number;
  destinationUrl?: string;
  status?: Affiliate["status"];
}
export type UpdateAffiliateInput = Partial<CreateAffiliateInput>;

export interface AffiliateService {
  list(workspaceId: string): Promise<ListResult<Affiliate>>;
  create(workspaceId: string, input: CreateAffiliateInput): Promise<Affiliate>;
  update(workspaceId: string, id: string, input: UpdateAffiliateInput): Promise<Affiliate>;
  remove(workspaceId: string, id: string): Promise<void>;
  /** Record a conversion (a referred sale) and credit the commission. */
  convert(workspaceId: string, id: string, amount: number): Promise<Affiliate>;
  /** Recent referral events (clicks + conversions) for the panel. */
  events(workspaceId: string, id: string): Promise<AffiliateEvent[]>;
}

export interface SequenceService {
  list(workspaceId: string): Promise<ListResult<Sequence>>;
  create(workspaceId: string, input: CreateSequenceInput): Promise<Sequence>;
  update(workspaceId: string, id: string, input: UpdateSequenceInput): Promise<Sequence>;
  remove(workspaceId: string, id: string): Promise<void>;
  /** Enroll a single contact or everyone with a tag into the sequence. */
  enroll(
    workspaceId: string,
    id: string,
    input: { contactId?: string; tag?: string },
  ): Promise<SequenceEnrollResult>;
  /** Active/finished enrollments for the sequence. */
  enrollments(workspaceId: string, id: string): Promise<SequenceEnrollment[]>;
  /** Computed send schedule (offsets from enrollment) — a dry-run preview. */
  preview(workspaceId: string, id: string): Promise<SequencePreviewStep[]>;
}

export interface CreateConversationInput {
  channel: Conversation["channel"];
  contactName: string;
  /** Optional recipient address for outbound delivery (WhatsApp phone / Telegram chat id). */
  contactHandle?: string;
}

export interface SendMessageInput {
  text: string;
}

/** Partial triage update for a conversation. */
export interface UpdateConversationInput {
  resolved?: boolean;
  /** Assignee email, or null / "" to unassign. */
  assignee?: string | null;
  labels?: string[];
  /** true = mark as unread again; false = mark as read. */
  unread?: boolean;
}

/** Assignee filter value meaning "only unassigned conversations". */
export const INBOX_UNASSIGNED = "__none__";

export interface ConversationQuery {
  /** Matches contact name, handle, labels and message text. */
  q?: string;
  channel?: ChannelId;
  status?: "open" | "resolved" | "all";
  /** Assignee email, or INBOX_UNASSIGNED. */
  assignee?: string;
  /** Only open chats whose last message is from the contact (nobody has answered). */
  waiting?: boolean;
  limit?: number;
  /** `nextCursor` from the previous page. */
  cursor?: string;
}

export interface ConversationPage extends ListResult<Conversation> {
  /** Pass back as `cursor` for the next page; null when this is the last one. */
  nextCursor?: string | null;
  /** Open conversations in the whole workspace (ignores the filters). */
  openCount?: number;
  /** Open chats waiting for an answer in the whole workspace (ignores the filters). */
  waitingCount?: number;
}

export interface InboxService {
  conversations(workspaceId: string, query?: ConversationQuery): Promise<ConversationPage>;
  messages(workspaceId: string, conversationId: string): Promise<Message[]>;
  /** Internal team note in the chat: stored in the panel, never sent to the contact. */
  addNote(workspaceId: string, conversationId: string, text: string): Promise<Message>;
  /** The brand's saved replies. */
  quickReplies(workspaceId: string): Promise<QuickReply[]>;
  /** Replace the brand's saved replies (max 50). */
  saveQuickReplies(workspaceId: string, items: QuickReply[]): Promise<QuickReply[]>;
  /** CRM contact whose phone matches the chat (null when there is none). */
  conversationContact(workspaceId: string, conversationId: string): Promise<{ contact: Contact | null }>;
  /** Send a photo, video, document, audio or voice note to a WhatsApp chat. */
  sendMedia(workspaceId: string, conversationId: string, input: { file: Blob; fileName: string; caption?: string; voice?: boolean }): Promise<Message>;
  /** Unread total and newest incoming message (polled to ring). */
  pulse(workspaceId: string): Promise<InboxPulse>;
  createConversation(workspaceId: string, input: CreateConversationInput): Promise<Conversation>;
  sendMessage(
    workspaceId: string,
    conversationId: string,
    input: SendMessageInput,
  ): Promise<Message>;
  setResolved(
    workspaceId: string,
    conversationId: string,
    resolved: boolean,
  ): Promise<Conversation>;
  updateConversation(
    workspaceId: string,
    conversationId: string,
    input: UpdateConversationInput,
  ): Promise<Conversation>;
  /** Delete a chat and its messages from the panel. */
  deleteConversation(workspaceId: string, conversationId: string): Promise<void>;
}

export interface MediaUploadSignature {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
}

export interface CreateAssetInput {
  type: MediaAsset["type"];
  title: string;
  url?: string;
  folderId?: string;
  tag?: string;
}

export interface MediaAssetQuery {
  folderId?: string;
  /** Full-text search over the title. */
  q?: string;
  /** Filter by exact tag. */
  tag?: string;
}

export interface UpdateAssetInput {
  title?: string;
  /** Empty string clears the tag. */
  tag?: string;
  /** Empty string moves to the root (no folder). */
  folderId?: string;
}

export interface MediaService {
  folders(workspaceId: string): Promise<MediaFolder[]>;
  /** Create a folder/category to organize the library. */
  createFolder(workspaceId: string, input: { label: string }): Promise<MediaFolder>;
  assets(workspaceId: string, query?: MediaAssetQuery): Promise<ListResult<MediaAsset>>;
  /** Distinct tags in the workspace (for filter chips). */
  tags(workspaceId: string): Promise<string[]>;
  /** Signed params for a direct browser→Cloudinary upload; null when unconfigured. */
  uploadSignature(workspaceId: string, folder?: string): Promise<MediaUploadSignature | null>;
  /** Upload a base64 image via the backend (ImgBB) and get its public URL. */
  uploadImage(workspaceId: string, image: string): Promise<{ url: string }>;
  /**
   * Save a file (image, video or document) on the app's own server and get its
   * public URL. `library` also adds it to the Biblioteca (optionally in a folder).
   */
  uploadFile(
    workspaceId: string,
    file: File,
    options?: { library?: boolean; folderId?: string },
  ): Promise<UploadFileResult>;
  createAsset(workspaceId: string, input: CreateAssetInput): Promise<MediaAsset>;
  updateAsset(workspaceId: string, id: string, input: UpdateAssetInput): Promise<MediaAsset>;
  removeAsset(workspaceId: string, id: string): Promise<void>;
}

export interface TemplateService {
  list(workspaceId: string): Promise<ListResult<Template>>;
  create(workspaceId: string, input: CreateTemplateInput): Promise<Template>;
  update(workspaceId: string, id: string, input: UpdateTemplateInput): Promise<Template>;
  remove(workspaceId: string, id: string): Promise<void>;
  /** Export all templates as CSV (name, category, body). */
  exportCsv(workspaceId: string): Promise<string>;
  /** Import templates from CSV; dedupes by name. */
  importCsv(workspaceId: string, csv: string): Promise<TemplateImportResult>;
}

export interface AutomationService {
  list(workspaceId: string): Promise<ListResult<Automation>>;
  create(workspaceId: string, input: CreateAutomationInput): Promise<Automation>;
  update(workspaceId: string, id: string, input: UpdateAutomationInput): Promise<Automation>;
  remove(workspaceId: string, id: string): Promise<void>;
  /** Trigger the automation's n8n webhook and increment its run count. */
  run(workspaceId: string, id: string): Promise<RunAutomationResult>;
  /** Dry-run the flow graph against a sample context; returns the execution trace. */
  test(workspaceId: string, id: string, input?: TestAutomationInput): Promise<AutomationTestResult>;
  /** Latest real executions (newest first), kept 30 days. */
  runs(workspaceId: string, id: string): Promise<AutomationRun[]>;
}

export interface PaymentMethodInput {
  kind: PaymentMethod["kind"];
  label: string;
  currency: PaymentMethod["currency"];
  details: Record<string, string>;
  instructions?: string;
  active?: boolean;
}

export interface CreatePaymentRequestInput {
  concept: string;
  amount: number;
  currency: PaymentRequest["currency"];
  contactId?: string;
  dueAt?: string;
  note?: string;
}

/** Status change or detail edit; `null` clears an optional field. */
export interface UpdatePaymentRequestInput {
  status?: PaymentRequest["status"];
  methodId?: string | null;
  reference?: string | null;
  note?: string | null;
  rejectReason?: string | null;
  dueAt?: string | null;
}

export interface PaymentService {
  /** Today's USDT → bolívares rate, or null when unknown. */
  vesRate(workspaceId: string): Promise<UsdtRate | null>;
  methods(workspaceId: string): Promise<PaymentMethod[]>;
  createMethod(workspaceId: string, input: PaymentMethodInput): Promise<PaymentMethod>;
  updateMethod(workspaceId: string, id: string, input: Partial<PaymentMethodInput>): Promise<PaymentMethod>;
  removeMethod(workspaceId: string, id: string): Promise<void>;
  list(workspaceId: string, filter?: { status?: PaymentRequest["status"]; contactId?: string }): Promise<PaymentRequest[]>;
  create(workspaceId: string, input: CreatePaymentRequestInput): Promise<PaymentRequest>;
  update(workspaceId: string, id: string, input: UpdatePaymentRequestInput): Promise<PaymentRequest>;
  /** The receipt a customer sent with a plan payment (Owner/Admin). */
  receipt(workspaceId: string, id: string): Promise<Blob>;
}

export interface ReportService {
  /** Stored weekly reports, newest first. */
  weekly(workspaceId: string): Promise<WeeklyReportSummary[]>;
  /** One stored week (weekStart = Monday, YYYY-MM-DD). */
  weeklyReport(workspaceId: string, weekStart: string): Promise<WeeklyReport>;
  /** The current week so far (live, not stored). */
  currentWeek(workspaceId: string): Promise<WeeklyReport>;
  settings(workspaceId: string): Promise<WeeklyReportSettings>;
  updateSettings(workspaceId: string, input: WeeklyReportSettings): Promise<WeeklyReportSettings>;
}

export interface TaskService {
  list(workspaceId: string): Promise<Task[]>;
  create(workspaceId: string, input: CreateTaskInput): Promise<Task>;
  update(workspaceId: string, id: string, input: UpdateTaskInput): Promise<Task>;
  remove(workspaceId: string, id: string): Promise<void>;
}

export interface AnalyticsService {
  /** `days` selects the reporting window (default 30). */
  snapshot(workspaceId: string, days?: number): Promise<AnalyticsSnapshot | null>;
}

export interface ConnectionService {
  list(workspaceId: string): Promise<Connection[]>;
  get(workspaceId: string, id: string): Promise<Connection | null>;
  upsert(workspaceId: string, input: UpsertConnectionInput): Promise<Connection>;
  remove(workspaceId: string, id: string): Promise<void>;
}

export interface GoogleStatus {
  /** Google OAuth client is configured on the server. */
  configured: boolean;
  /** This workspace has a connected Google account. */
  connected: boolean;
  email: string | null;
}

/** Masked view of stored integration credentials (never the raw secret). */
export interface CredentialStatus {
  configured: boolean;
  preview: Record<string, string>;
}

export interface IntegrationService {
  catalog(workspaceId: string): Promise<Integration[]>;
  googleStatus(workspaceId: string): Promise<GoogleStatus>;
  /** Returns the Google consent URL to redirect the browser to. */
  googleAuthUrl(workspaceId: string): Promise<string>;
  googleDisconnect(workspaceId: string): Promise<void>;
  /** Facebook/Instagram: what is connected and whether «Continuar con Facebook» is set up. */
  metaStatus(workspaceId: string): Promise<MetaConnectStatus>;
  /** Facebook Login URL to send the browser to. */
  metaAuthUrl(workspaceId: string): Promise<string>;
  /** Pages a pasted token (or a «Continuar con Facebook» pick) manages. */
  metaPages(workspaceId: string, input: { token?: string; pick?: string }): Promise<MetaPage[]>;
  /** Save a Page (and its Instagram) as the brand's Facebook/Instagram connections. */
  metaConnect(
    workspaceId: string,
    input: { token?: string; pick?: string; pageId: string; instagram?: boolean },
  ): Promise<MetaPage>;
  /** Ask Meta whether the saved connections still work. */
  metaCheck(workspaceId: string): Promise<MetaCheck>;
  /** Which providers have credentials stored (masked previews only). */
  credentials(workspaceId: string): Promise<Record<string, CredentialStatus>>;
  /** Save (encrypted) the API keys/tokens the user pasted for a provider. */
  saveCredential(
    workspaceId: string,
    provider: string,
    data: Record<string, string>,
  ): Promise<void>;
  /** Remove a provider's stored credentials. */
  removeCredential(workspaceId: string, provider: string): Promise<void>;
}

export interface NotificationService {
  list(workspaceId: string): Promise<Notification[]>;
  unreadCount(workspaceId: string): Promise<number>;
  /** Mark every unread notification in the workspace as read. Returns the count updated. */
  markAllRead(workspaceId: string): Promise<{ updated: number }>;
  /** Mark one notice as read (tapping it). */
  markRead(workspaceId: string, id: string): Promise<void>;
}

export interface AddMemberInput {
  email: string;
  role: Role;
}

/** A pending invitation for an email that has no account yet. */
export interface TeamInvitation {
  id: string;
  email: string;
  role: Role;
  invitedByName: string | null;
  expiresAt: string;
  createdAt: string;
}

/** A shareable link that lets teammates join the brand with a fixed role. */
export interface InviteLink {
  id: string;
  role: Role;
  createdByName: string | null;
  /** How many people may use it; null = no limit. */
  maxUses: number | null;
  uses: number;
  expiresAt: string;
  createdAt: string;
}

/** A link just created: the only time its address is shown. */
export interface CreatedInviteLink extends InviteLink {
  url: string;
}

export interface CreateInviteLinkInput {
  role: Role;
  /** Days it lasts (1–30, default 7). */
  days?: number;
  maxUses?: number;
}

/** What the /join page shows before joining. */
export interface InviteLinkPreview {
  workspaceSlug: string;
  workspaceName: string;
  role: Role;
  invitedByName: string | null;
  expiresAt: string;
  /** Why the link can't be used, or null while it works. */
  problem: string | null;
}

/** Result of addMember: whether an existing user was added or an email invited. */
export interface AddMemberResult {
  status: "added" | "invited";
}

export interface TeamService {
  members(workspaceId: string): Promise<TeamMember[]>;
  roles(workspaceId: string): Promise<RoleDefinition[]>;
  /**
   * Add a registered user (or change their role), OR invite an email that has
   * no account yet — the invitee joins automatically when they register.
   */
  addMember(workspaceId: string, input: AddMemberInput): Promise<AddMemberResult>;
  removeMember(workspaceId: string, userId: string): Promise<void>;
  /** Pending invitations (emails invited but not yet registered). */
  invitations(workspaceId: string): Promise<TeamInvitation[]>;
  /** Revoke a pending invitation. */
  revokeInvitation(workspaceId: string, invitationId: string): Promise<void>;
  /** Shareable invite links that still work. */
  inviteLinks(workspaceId: string): Promise<InviteLink[]>;
  createInviteLink(workspaceId: string, input: CreateInviteLinkInput): Promise<CreatedInviteLink>;
  revokeInviteLink(workspaceId: string, linkId: string): Promise<void>;
}

export interface AuditService {
  logs(workspaceId: string): Promise<AuditLogEntry[]>;
}

/**
 * Provider-facing contracts (external integrations). Phase 2 only — declared
 * so the UI and future NestJS modules agree on the shape ahead of time.
 */
export interface AiVariant {
  tag: string;
  text: string;
}

export interface GenerateVariantsInput {
  prompt: string;
  channel: string;
  tone: string;
  /** Content type (caption / anuncio / email / bio / hilo). */
  format?: string;
  /** Desired length (corto / medio / largo). */
  length?: string;
}

/** One planned post in an AI-generated content plan. */
export interface AiContentPlanItem {
  /** 1-based day offset from today. */
  day: number;
  channel: ChannelId;
  title: string;
  copy: string;
  hashtags?: string[];
}

export interface GenerateContentPlanInput {
  topic: string;
  /** Number of days to plan (default 7). */
  days?: number;
  /** Channels to spread the plan across (default a sensible mix). */
  channels?: ChannelId[];
  tone?: string;
}

export interface AiUsage {
  period: string;
  calls: number;
  tokens: number;
  /** Effective monthly quota (plan limit, capped by any operator override). `null` = unlimited. */
  quota: number | null;
  /** Effective plan for this workspace — lets the UI show a tier-aware upgrade prompt. */
  planId: PlanId;
  planName: string;
}

export interface AiRecommendation {
  titulo: string;
  detalle: string;
  categoria: string;
}
export interface BestTimes {
  sampleSize: number;
  topDay: string | null;
  topHour: string | null;
  byDay: { label: string; count: number }[];
}
export interface AiRecommendationsResult {
  recommendations: AiRecommendation[];
  times: BestTimes;
  aiConfigured: boolean;
}

export interface AiService {
  generateVariants(workspaceId: string, input: GenerateVariantsInput): Promise<AiVariant[]>;
  generateContentPlan(
    workspaceId: string,
    input: GenerateContentPlanInput,
  ): Promise<AiContentPlanItem[]>;
  suggestHashtags(workspaceId: string, input: { prompt: string }): Promise<string[]>;
  /** Generate a flyer image from a prompt. Returns a URL (data: or hosted). */
  generateImage(
    workspaceId: string,
    input: { prompt: string; size?: string },
  ): Promise<{ url: string }>;
  usage(workspaceId: string): Promise<AiUsage>;
  improve(workspaceId: string, input: { message: string }): Promise<{ text: string }>;
  recommendations(workspaceId: string): Promise<AiRecommendationsResult>;
  /** Conversational sales agent: full chat history in, next assistant reply out. */
  chat(
    workspaceId: string,
    input: {
      messages: { role: "user" | "assistant"; content: string }[];
      system?: string;
      /** "asistente" = panel assistant (sees every section, can act); default "ventas". */
      mode?: "asistente" | "ventas";
    },
  ): Promise<{ reply: string }>;
}

export interface SendMessageExternalInput {
  channel: string;
  to: string;
  body: string;
}

export interface MessagingService {
  send(workspaceId: string, input: SendMessageExternalInput): Promise<{ id: string }>;
}

export interface PlanUsage {
  contacts: number;
  campaigns: number;
  teamMembers: number;
  aiCalls: number;
}

export interface BillingStatus {
  /** Stripe secret key is present on the server. */
  configured: boolean;
  /** The workspace already has a Stripe customer. */
  customer: boolean;
  subscriptionStatus: string | null;
  priceId: string | null;
  /** Effective plan for this workspace ("free" | "pro"). */
  planId: PlanId;
  planName: string;
  /** The plan's limits (null value = unlimited). */
  limits: PlanLimits;
  /** Current usage counts for the limited resources. */
  usage: PlanUsage;
}

export interface CheckoutInput {
  priceId?: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CreateWorkspaceInput {
  name: string;
  kind?: WorkspaceKind;
  accent?: string;
  tagline?: string;
  goals?: string[];
}

/** Brand edits; name, kind, color and tagline only apply to brands users created. */
export type UpdateWorkspaceInput = Partial<CreateWorkspaceInput>;

export interface CreateProductInput {
  name: string;
  description?: string | null;
  category?: string | null;
  prices?: Record<string, string>;
  images?: Product["images"];
  sku?: string | null;
  stock?: number | null;
  active?: boolean;
}

export interface ProductService {
  list(workspaceId: string): Promise<Product[]>;
  create(workspaceId: string, input: CreateProductInput): Promise<Product>;
  update(workspaceId: string, id: string, input: Partial<CreateProductInput>): Promise<Product>;
  remove(workspaceId: string, id: string): Promise<void>;
}

export interface PublisherService {
  list(workspaceId: string): Promise<PublisherItem[]>;
  decide(workspaceId: string, id: string, decision: "aprobar" | "descartar"): Promise<PublisherItem>;
  setup(workspaceId: string): Promise<PublisherSetup>;
  /** A new key for n8n (replaces the old one); shown only this once. */
  newKey(workspaceId: string): Promise<{ key: string; setup: PublisherSetup }>;
  removeKey(workspaceId: string): Promise<PublisherSetup>;
}

export interface WhatsappStatus {
  status: "disconnected" | "connecting" | "qr" | "connected";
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
  /** QR (data URL) when status is "qr"; lets the panel show it via HTTP polling. */
  qr?: string | null;
  /** Cross-process facts + last events, for the panel's "Diagnóstico". */
  diagnostics?: {
    pid: number;
    node: string;
    sessionDir: string;
    hasCreds: boolean;
    owner: { pid: number; fresh: boolean; mine: boolean } | null;
    events: string[];
  };
}

export interface WhatsappService {
  status(workspaceId: string): Promise<WhatsappStatus>;
  connect(workspaceId: string): Promise<WhatsappStatus>;
  reconnect(workspaceId: string): Promise<WhatsappStatus>;
  disconnect(workspaceId: string): Promise<WhatsappStatus>;
  sync(workspaceId: string): Promise<WhatsappStatus>;
  /** Forget the stored pairing and start a fresh QR pairing. */
  relink(workspaceId: string): Promise<WhatsappStatus>;
  /** Active checks (Baileys load, WhatsApp reachability, writable dir…) as readable lines. */
  diagnose(workspaceId: string): Promise<{ lines: string[] }>;
  /** Every WhatsApp number of the brand (main first). */
  lines(workspaceId: string): Promise<WhatsappStatus[]>;
  /** Link one more number; it shows its own QR. */
  addLine(workspaceId: string, label?: string): Promise<WhatsappStatus>;
  renameLine(workspaceId: string, line: number, label: string): Promise<WhatsappStatus>;
  lineAction(workspaceId: string, line: number, action: WhatsappLineAction): Promise<WhatsappStatus>;
  /** Unlink an extra number (its groups go; its chats stay). */
  removeLine(workspaceId: string, line: number): Promise<void>;
  /** Ask WhatsApp for the contact list again (names as saved in the phone). */
  refreshNames(workspaceId: string): Promise<{ lines: number }>;
}

/** Browser push notices (new chat messages with the panel closed). */
export interface PushService {
  /** Server key the browser needs to subscribe. */
  key(): Promise<{ publicKey: string }>;
  subscribe(input: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<{ ok: true }>;
  unsubscribe(endpoint: string): Promise<{ ok: true }>;
  devices(): Promise<{ devices: { device: string | null; createdAt: string }[] }>;
  test(): Promise<{ sent: number }>;
}

export type WhatsappLineAction = "connect" | "relink" | "disconnect" | "sync";

/** Health of the "NV Agente PC" companion that publishes to Facebook/Instagram from the operator's computer. */
export interface PcAgentStatus {
  online: boolean;
  lastSeenAt: string | null;
  hostname: string | null;
  facebook: boolean;
  instagram: boolean;
  /** Posts waiting for the agent (scheduled/publishing on fb/ig). */
  pending: number;
}

export interface PcAgentService {
  status(workspaceId: string): Promise<PcAgentStatus>;
}

export interface TelegramStatus {
  // "password" = the account has 2FA; it's waiting for the user's password.
  status: "disconnected" | "connecting" | "qr" | "password" | "connected";
  provider: "mtproto";
  /** 1 = the brand's main account; 2, 3… = extra accounts. */
  line?: number;
  /** Name the user gave the account («Ventas»). */
  label?: string | null;
  /** QR (data URL) while status is "qr", for extra accounts (polled over HTTP). */
  qr?: string | null;
  username: string | null;
  phone: string | null;
  lastConnectionAt: string | null;
  groupsCount: number;
  /** Last failure reason, surfaced in the panel (null when healthy). */
  error?: string | null;
}

export interface TelegramService {
  status(workspaceId: string): Promise<TelegramStatus>;
  connect(workspaceId: string): Promise<TelegramStatus>;
  reconnect(workspaceId: string): Promise<TelegramStatus>;
  disconnect(workspaceId: string): Promise<TelegramStatus>;
  sync(workspaceId: string): Promise<TelegramStatus>;
  /** Submit the 2FA password when status is "password". */
  submitPassword(workspaceId: string, password: string): Promise<TelegramStatus>;
  /** Every Telegram account of the brand (main first). */
  lines(workspaceId: string): Promise<TelegramStatus[]>;
  /** Link one more account; it shows its own QR. */
  addLine(workspaceId: string, label?: string): Promise<TelegramStatus>;
  renameLine(workspaceId: string, line: number, label: string): Promise<TelegramStatus>;
  lineAction(workspaceId: string, line: number, action: TelegramLineAction): Promise<TelegramStatus>;
  /** 2FA password of an extra account. */
  linePassword(workspaceId: string, line: number, password: string): Promise<TelegramStatus>;
  /** Unlink an extra account (its groups go; its chats stay). */
  removeLine(workspaceId: string, line: number): Promise<void>;
}

export type TelegramLineAction = "connect" | "disconnect" | "sync";

/** A user as seen by the platform super-admin, with all their memberships. */
export interface AdminUser {
  id: string;
  email: string;
  name: string;
  memberships: { workspaceSlug: string; role: Role }[];
}

/** Platform super-admin: control every user and their roles across workspaces. */
export interface AdminService {
  users(): Promise<AdminUser[]>;
  workspaces(): Promise<Workspace[]>;
  setMembership(input: { email: string; workspaceSlug: string; role: Role }): Promise<{ ok: true }>;
  removeMembership(userId: string, workspaceSlug: string): Promise<void>;
  /** Brands on a free trial or paid plan. */
  access(): Promise<AdminAccessRow[]>;
  /** Add paid days to a brand (after checking its payment). */
  activate(workspaceSlug: string, days: number): Promise<WorkspaceAccess>;
  /** Every user with their last access, and the latest sign-ins. */
  logins(): Promise<AdminLogins>;
  /** Panel visits of the last `days` days (1–90). */
  activity(days: number): Promise<AdminActivity>;
  /** «I am using the panel»: page change or once a minute while visible. */
  ping(input: PanelPing): Promise<void>;
  /** How outgoing email is set up. */
  mailStatus(): Promise<{ provider: MailProvider }>;
  /** Plan payments customers sent (waiting ones first). */
  planPayments(): Promise<PlanPaymentReview[]>;
  /** The receipt file of a plan payment. */
  planPaymentReceipt(id: string): Promise<Blob>;
  approvePlanPayment(id: string): Promise<PlanPaymentReview>;
  rejectPlanPayment(id: string, reason: string): Promise<PlanPaymentReview>;
  /** Today's USDT rate used for bolívares, and where it came from. */
  usdtRate(): Promise<{ rate: UsdtRate | null }>;
  /** Send a test email to the signed-in admin. */
  mailTest(): Promise<{ provider: MailProvider; sent: boolean; to: string }>;
  /** Whether plan payments can be announced by WhatsApp. */
  whatsappAlert(): Promise<WhatsappAlertStatus>;
  /** Send a test WhatsApp alert to the operator's number. */
  whatsappAlertTest(): Promise<WhatsappAlertStatus & { sent: boolean }>;
}

/** Outgoing email: own mailbox (SMTP), Resend, or not set up. */
export type MailProvider = "smtp" | "resend" | "none";

/** Free trial and plan payment of a customer brand (open after the trial ends). */
export interface AccessService {
  overview(workspaceId: string): Promise<AccessOverview>;
  /** Send the reference of a plan payment for the operator to check. */
  pay(workspaceId: string, input: AccessPaymentInput): Promise<AccessOverview>;
}

export interface BrandLinksService {
  get(workspaceId: string): Promise<BrandLinks>;
  set(workspaceId: string, input: BrandLinks): Promise<BrandLinks>;
}

export interface SampleDataService {
  summary(workspaceId: string): Promise<SampleDataSummary>;
  /** Owner/Admin: delete only the example records. */
  remove(workspaceId: string): Promise<SampleDataSummary>;
}

export interface WorkspaceService {
  /** All workspaces (built-in config + user-created). */
  list(): Promise<Workspace[]>;
  create(input: CreateWorkspaceInput): Promise<Workspace>;
  update(slug: string, input: UpdateWorkspaceInput): Promise<Workspace>;
  /** Deletes the brand and all its data; `confirmName` must equal its name. */
  remove(slug: string, confirmName: string): Promise<void>;
}

export interface OnboardingService {
  /** The workspace's first-value checklist, with data-derived completion. */
  status(workspaceId: string): Promise<OnboardingStatus>;
  /** Hide the checklist for the current user; returns the updated status. */
  dismiss(workspaceId: string): Promise<OnboardingStatus>;
}

export interface ChangelogService {
  /** The current user's changelog state (product-wide, not workspace-scoped). */
  status(): Promise<ChangelogStatus>;
  /** Mark all current entries as seen; returns the updated status. */
  markSeen(): Promise<ChangelogStatus>;
}

export interface FeedbackService {
  /** Submit in-app feedback for the current workspace. */
  submit(workspaceId: string, input: CreateFeedbackInput): Promise<Feedback>;
}

export interface SystemService {
  /** Live platform health (public; product-wide, not workspace-scoped). */
  status(): Promise<SystemStatus>;
}

export interface BillingService {
  status(workspaceId: string): Promise<BillingStatus>;
  checkout(workspaceId: string, input: CheckoutInput): Promise<{ url: string }>;
  portalUrl(workspaceId: string, returnUrl: string): Promise<string | null>;
}

/** All services the UI can resolve. */
export interface Services {
  workspaces: WorkspaceService;
  onboarding: OnboardingService;
  changelog: ChangelogService;
  feedback: FeedbackService;
  system: SystemService;
  whatsapp: WhatsappService;
  telegram: TelegramService;
  admin: AdminService;
  campaigns: CampaignService;
  posts: PostService;
  calendar: CalendarService;
  contacts: ContactService;
  groups: GroupService;
  social: SocialService;
  segments: SegmentService;
  forms: FormService;
  funnels: FunnelService;
  sequences: SequenceService;
  affiliates: AffiliateService;
  inbox: InboxService;
  media: MediaService;
  templates: TemplateService;
  automations: AutomationService;
  designs: DesignService;
  analytics: AnalyticsService;
  connections: ConnectionService;
  integrations: IntegrationService;
  notifications: NotificationService;
  team: TeamService;
  tasks: TaskService;
  reports: ReportService;
  payments: PaymentService;
  audit: AuditService;
  ai: AiService;
  pcAgent: PcAgentService;
  messaging: MessagingService;
  billing: BillingService;
  access: AccessService;
  sampleData: SampleDataService;
  brandLinks: BrandLinksService;
  products: ProductService;
  publisher: PublisherService;
  push: PushService;
}
