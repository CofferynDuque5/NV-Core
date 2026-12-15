import type {
  ContactFieldDef,
  Product,
  PublisherItem,
  PublisherSetup,
  AccessOverview,
  SampleDataSummary,
  BrandLinks,
  GroupRulesCheck,
  SendSettings,
  AdminAccessRow,
  AdminLogins,
  AdminActivity,
  MailProvider,
  WorkspaceAccess,
  AiContentPlanItem,
  AiRecommendationsResult,
  AiUsage,
  AnalyticsSnapshot,
  Automation,
  AutomationRun,
  AutomationTestResult,
  CampaignImportResult,
  ChangelogStatus,
  ContactNote,
  Affiliate,
  AffiliateEvent,
  Feedback,
  Form,
  Funnel,
  Sequence,
  SequenceEnrollment,
  SequenceEnrollResult,
  SequencePreviewStep,
  ContactImportResult,
  Design,
  BillingStatus,
  Campaign,
  DayActivity,
  CalendarEvent,
  Connection,
  Contact,
  Conversation,
  ConversationPage,
  CredentialStatus,
  GoogleStatus,
  MetaCheck,
  MetaConnectStatus,
  MetaPage,
  Group,
  Integration,
  ListResult,
  MediaAsset,
  MediaFolder,
  MediaUploadSignature,
  Message,
  InboxPulse,
  Notification,
  OnboardingStatus,
  Post,
  RoleDefinition,
  Segment,
  SegmentPreview,
  SendLogEntry,
  Services,
  SocialInsights,
  SocialResult,
  SocialStatus,
  SystemStatus,
  Template,
  TemplateImportResult,
  TeamMember,
  TeamInvitation,
  InviteLink,
  CreatedInviteLink,
  AddMemberResult,
  AuditLogEntry,
  AdminUser,
  Workspace,
  WhatsappStatus,
  TelegramStatus,
  PcAgentStatus,
  Task,
  WeeklyReport,
  WeeklyReportSettings,
  WeeklyReportSummary,
  PaymentMethod,
  PaymentRequest,
  PlanPaymentReview,
  UploadFileResult,
  UsdtRate,
  WhatsappAlertStatus,
  QuickReply,
} from "@nv/domain";
import { deviceHeaders } from "@/lib/device";

/**
 * HTTP adapters — implement the shared `Services` contract against the NestJS
 * API (@nv/api). Enabled only when VITE_API_URL is set (see
 * ./configure-services). Response shapes match the backend 1:1.
 */
export interface HttpAdapterOptions {
  baseUrl: string;
  /** Supplies the current access token (or null) for each request. */
  getToken?: () => string | null;
  /** Tries to renew the session; returns a fresh token or null. */
  refresh?: () => Promise<string | null>;
  /** Invoked when the session can't be renewed (clear session + redirect). */
  onUnauthorized?: () => void;
}

function createClient(opts: HttpAdapterOptions) {
  const base = opts.baseUrl.replace(/\/$/, "");

  function authHeaders(): Record<string, string> {
    const token = opts.getToken?.();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  async function raw(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    // FormData (file uploads) goes as-is: the browser sets the multipart boundary.
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;
    return fetch(`${base}/api${path}`, {
      method,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
        ...authHeaders(),
        ...extraHeaders,
      },
      body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  async function parse<T>(res: Response, path: string): Promise<T> {
    const text = await res.text();
    if (!res.ok) {
      // Surface the server's real message ("Proveedor de IA no configurado…",
      // validation errors…) instead of an opaque status code.
      let message = "";
      try {
        const body = JSON.parse(text) as { message?: string | string[] };
        message = Array.isArray(body?.message) ? body.message.join(" · ") : (body?.message ?? "");
      } catch {
        /* non-JSON body */
      }
      throw new Error(message || `API ${res.status} on ${path}`);
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Runs a request; on 401 tries a single refresh + retry, else signs out. */
  async function authed(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response> {
    let res = await raw(method, path, body, headers);
    if (res.status === 401 && opts.refresh) {
      const token = await opts.refresh();
      if (token) res = await raw(method, path, body, headers);
    }
    if (res.status === 401) {
      opts.onUnauthorized?.();
      throw new Error(`API 401 on ${method} ${path}`);
    }
    return res;
  }

  async function send<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return parse<T>(await authed(method, path, body, headers), `${method} ${path}`);
  }

  /** A file the API serves (e.g. a payment receipt), as a Blob. */
  async function blob(path: string): Promise<Blob> {
    const res = await authed("GET", path);
    if (!res.ok) await parse(res, `GET ${path}`);
    return res.blob();
  }

  const get = <T>(path: string) => send<T>("GET", path);
  const post = <T>(path: string, body: unknown) => send<T>("POST", path, body);
  const patch = <T>(path: string, body: unknown) => send<T>("PATCH", path, body);
  const put = <T>(path: string, body: unknown) => send<T>("PUT", path, body);
  const del = <T>(path: string, body?: unknown) => send<T>("DELETE", path, body);
  /** POST that also says which device asks (one free trial per device). */
  const postFromDevice = async <T>(path: string, body: unknown) => send<T>("POST", path, body, await deviceHeaders());

  return { get, post, patch, put, del, blob, postFromDevice };
}

export function createHttpAdapters(opts: HttpAdapterOptions): Services {
  const { get, post, patch, put, del, blob, postFromDevice } = createClient(opts);
  const ws = (id: string) => `/workspaces/${encodeURIComponent(id)}`;

  return {
    workspaces: {
      list: () => get<Workspace[]>(`/workspaces`),
      create: (input) => postFromDevice<Workspace>(`/workspaces`, input),
      update: (slug, input) => patch<Workspace>(`/workspaces/${slug}`, input),
      remove: (slug, confirmName) => del<void>(`/workspaces/${slug}`, { confirmName }),
    },
    onboarding: {
      status: (id) => get<OnboardingStatus>(`/workspaces/${id}/onboarding`),
      dismiss: (id) => post<OnboardingStatus>(`/workspaces/${id}/onboarding/dismiss`, {}),
    },
    changelog: {
      status: () => get<ChangelogStatus>(`/me/changelog`),
      markSeen: () => post<ChangelogStatus>(`/me/changelog/seen`, {}),
    },
    feedback: {
      submit: (id, input) => post<Feedback>(`/workspaces/${id}/feedback`, input),
    },
    system: {
      status: () => get<SystemStatus>(`/health/status`),
    },
    whatsapp: {
      status: (id) => get<WhatsappStatus>(`${ws(id)}/whatsapp/status`),
      connect: (id) => post<WhatsappStatus>(`${ws(id)}/whatsapp/connect`, {}),
      reconnect: (id) => post<WhatsappStatus>(`${ws(id)}/whatsapp/reconnect`, {}),
      disconnect: (id) => post<WhatsappStatus>(`${ws(id)}/whatsapp/disconnect`, {}),
      sync: (id) => post<WhatsappStatus>(`${ws(id)}/whatsapp/sync`, {}),
      relink: (id) => post<WhatsappStatus>(`${ws(id)}/whatsapp/relink`, {}),
      diagnose: (id) => post<{ lines: string[] }>(`${ws(id)}/whatsapp/diagnose`, {}),
      refreshNames: (id) => post<{ lines: number }>(`${ws(id)}/whatsapp/refresh-names`, {}),
      lines: (id) => get<WhatsappStatus[]>(`${ws(id)}/whatsapp/lines`),
      addLine: (id, label) => post<WhatsappStatus>(`${ws(id)}/whatsapp/lines`, { label }),
      renameLine: (id, line, label) => patch<WhatsappStatus>(`${ws(id)}/whatsapp/lines/${line}`, { label }),
      lineAction: (id, line, action) => post<WhatsappStatus>(`${ws(id)}/whatsapp/lines/${line}/${action}`, {}),
      removeLine: (id, line) => del<void>(`${ws(id)}/whatsapp/lines/${line}`),
    },
    pcAgent: {
      status: (id) => get<PcAgentStatus>(`${ws(id)}/pc-agent/status`),
    },
    telegram: {
      status: (id) => get<TelegramStatus>(`${ws(id)}/telegram/status`),
      connect: (id) => post<TelegramStatus>(`${ws(id)}/telegram/connect`, {}),
      reconnect: (id) => post<TelegramStatus>(`${ws(id)}/telegram/reconnect`, {}),
      disconnect: (id) => post<TelegramStatus>(`${ws(id)}/telegram/disconnect`, {}),
      sync: (id) => post<TelegramStatus>(`${ws(id)}/telegram/sync`, {}),
      submitPassword: (id, password) =>
        post<TelegramStatus>(`${ws(id)}/telegram/password`, { password }),
      lines: (id) => get<TelegramStatus[]>(`${ws(id)}/telegram/lines`),
      addLine: (id, label) => post<TelegramStatus>(`${ws(id)}/telegram/lines`, { label }),
      renameLine: (id, line, label) => patch<TelegramStatus>(`${ws(id)}/telegram/lines/${line}`, { label }),
      lineAction: (id, line, action) => post<TelegramStatus>(`${ws(id)}/telegram/lines/${line}/${action}`, {}),
      linePassword: (id, line, password) =>
        post<TelegramStatus>(`${ws(id)}/telegram/lines/${line}/password`, { password }),
      removeLine: (id, line) => del<void>(`${ws(id)}/telegram/lines/${line}`),
    },
    admin: {
      users: () => get<AdminUser[]>(`/admin/users`),
      workspaces: () => get<Workspace[]>(`/admin/workspaces`),
      setMembership: (input) => post<{ ok: true }>(`/admin/memberships`, input),
      removeMembership: (userId, workspaceSlug) =>
        del<void>(
          `/admin/memberships/${encodeURIComponent(userId)}/${encodeURIComponent(workspaceSlug)}`,
        ),
      access: () => get<AdminAccessRow[]>(`/admin/access`),
      logins: () => get<AdminLogins>(`/admin/logins`),
      activity: (days) => get<AdminActivity>(`/admin/activity?days=${encodeURIComponent(String(days))}`),
      ping: (input) => post<void>(`/activity/ping`, input),
      mailStatus: () => get<{ provider: MailProvider }>(`/admin/mail`),
      mailTest: () => post<{ provider: MailProvider; sent: boolean; to: string }>(`/admin/mail/test`, {}),
      planPayments: () => get<PlanPaymentReview[]>(`/admin/plan-payments`),
      planPaymentReceipt: (id) => blob(`/admin/plan-payments/${encodeURIComponent(id)}/receipt`),
      approvePlanPayment: (id) => post<PlanPaymentReview>(`/admin/plan-payments/${encodeURIComponent(id)}/approve`, {}),
      rejectPlanPayment: (id, reason) =>
        post<PlanPaymentReview>(`/admin/plan-payments/${encodeURIComponent(id)}/reject`, { reason }),
      usdtRate: () => get<{ rate: UsdtRate | null }>(`/admin/usdt-rate`),
      whatsappAlert: () => get<WhatsappAlertStatus>(`/admin/whatsapp-alert`),
      whatsappAlertTest: () => post<WhatsappAlertStatus & { sent: boolean }>(`/admin/whatsapp-alert/test`, {}),
      activate: (slug, days) =>
        post<WorkspaceAccess>(`/admin/access/${encodeURIComponent(slug)}/activate`, { days }),
    },
    brandLinks: {
      get: (id) => get<BrandLinks>(`${ws(id)}/brand-links`),
      set: (id, input) => put<BrandLinks>(`${ws(id)}/brand-links`, input),
    },
    push: {
      key: () => get<{ publicKey: string }>(`/push/key`),
      subscribe: (input) => post<{ ok: true }>(`/push/subscribe`, input),
      unsubscribe: (endpoint) => del<{ ok: true }>(`/push/subscribe`, { endpoint }),
      devices: () => get<{ devices: { device: string | null; createdAt: string }[] }>(`/push/devices`),
      test: () => post<{ sent: number }>(`/push/test`, {}),
    },
    publisher: {
      list: (id) => get<PublisherItem[]>(`${ws(id)}/publisher`),
      decide: (id, itemId, decision) =>
        post<PublisherItem>(`${ws(id)}/publisher/${encodeURIComponent(itemId)}/decision`, { decision }),
      setup: (id) => get<PublisherSetup>(`${ws(id)}/publisher/setup`),
      newKey: (id) => post<{ key: string; setup: PublisherSetup }>(`${ws(id)}/publisher/key`, {}),
      removeKey: (id) => del<PublisherSetup>(`${ws(id)}/publisher/key`),
    },
    products: {
      list: (id) => get<Product[]>(`${ws(id)}/products`),
      create: (id, input) => post<Product>(`${ws(id)}/products`, input),
      update: (id, pid, input) => patch<Product>(`${ws(id)}/products/${pid}`, input),
      remove: (id, pid) => del<void>(`${ws(id)}/products/${pid}`),
    },
    sampleData: {
      summary: (id) => get<SampleDataSummary>(`${ws(id)}/sample-data`),
      remove: (id) => del<SampleDataSummary>(`${ws(id)}/sample-data`),
    },
    access: {
      overview: (id) => get<AccessOverview>(`${ws(id)}/access`),
      pay: (id, input) => {
        const form = new FormData();
        if (input.planId) form.set("planId", input.planId);
        form.set("methodId", input.methodId);
        form.set("reference", input.reference);
        form.set("payer", JSON.stringify(input.payer));
        form.set("receipt", input.receipt, input.receipt.name);
        return post<AccessOverview>(`${ws(id)}/access/pay`, form);
      },
    },
    campaigns: {
      list: (id) => get<ListResult<Campaign>>(`${ws(id)}/campaigns`),
      get: (id, cid) => get<Campaign | null>(`${ws(id)}/campaigns/${cid}`),
      create: (id, input) => post<Campaign>(`${ws(id)}/campaigns`, input),
      update: (id, cid, input) => patch<Campaign>(`${ws(id)}/campaigns/${cid}`, input),
      remove: (id, cid) => del<void>(`${ws(id)}/campaigns/${cid}`),
      run: (id, cid) => post<Campaign | null>(`${ws(id)}/campaigns/${cid}/run`, {}),
      activity: (id, since) =>
        get<DayActivity>(`${ws(id)}/campaigns/activity?since=${encodeURIComponent(since)}`),
      pause: (id, cid) => post<Campaign>(`${ws(id)}/campaigns/${cid}/pause`, {}),
      decideSend: (id, cid, slot, decision) =>
        post<{ state: "confirmed" | "skipped" }>(`${ws(id)}/campaigns/${cid}/confirm-send`, { slot, decision }),
      resume: (id, cid) => post<Campaign>(`${ws(id)}/campaigns/${cid}/resume`, {}),
      logs: (id) => get<SendLogEntry[]>(`${ws(id)}/campaigns/logs`),
      clearLogs: (id) => del<{ deleted: number }>(`${ws(id)}/campaigns/logs`),
      exportCsv: (id) => get<{ csv: string }>(`${ws(id)}/campaigns/export`).then((r) => r.csv),
      importCsv: (id, csv) => post<CampaignImportResult>(`${ws(id)}/campaigns/import`, { csv }),
      duplicate: (id, cid) => post<Campaign>(`${ws(id)}/campaigns/${cid}/duplicate`, {}),
      retryFailed: (id, cid) => post<{ retried: number }>(`${ws(id)}/campaigns/${cid}/retry-failed`, {}),
      pauseAll: (id) => post<{ paused: number }>(`${ws(id)}/campaigns/pause-all`, {}),
    },
    posts: {
      list: (id) => get<ListResult<Post>>(`${ws(id)}/posts`),
      today: (id) => get<Post[]>(`${ws(id)}/posts/today`),
      create: (id, input) => post<Post>(`${ws(id)}/posts`, input),
      update: (id, pid, input) => patch<Post>(`${ws(id)}/posts/${pid}`, input),
      duplicate: (id, pid, input) => post<Post>(`${ws(id)}/posts/${pid}/duplicate`, input),
      remove: (id, pid) => del<void>(`${ws(id)}/posts/${pid}`),
    },
    calendar: {
      events: (id, month) => get<CalendarEvent[]>(`${ws(id)}/calendar/events?month=${month}`),
    },
    contacts: {
      list: (id, query) => {
        const p = new URLSearchParams();
        p.set("pageSize", String(query?.pageSize ?? 100));
        if (query?.page) p.set("page", String(query.page));
        if (query?.q) p.set("q", query.q);
        if (query?.stage) p.set("stage", query.stage);
        if (query?.segment) p.set("segment", query.segment);
        return get<ListResult<Contact>>(`${ws(id)}/contacts?${p.toString()}`);
      },
      create: (id, input) => post<Contact>(`${ws(id)}/contacts`, input),
      update: (id, cid, input) => patch<Contact>(`${ws(id)}/contacts/${cid}`, input),
      remove: (id, cid) => del<void>(`${ws(id)}/contacts/${cid}`),
      notes: (id, cid) => get<ContactNote[]>(`${ws(id)}/contacts/${cid}/notes`),
      addNote: (id, cid, body) => post<ContactNote>(`${ws(id)}/contacts/${cid}/notes`, { body }),
      removeNote: (id, cid, noteId) => del<void>(`${ws(id)}/contacts/${cid}/notes/${noteId}`),
      setOptOut: (id, cid, optedOut) =>
        post<Contact>(`${ws(id)}/contacts/${cid}/${optedOut ? "opt-out" : "opt-in"}`, {}),
      exportCsv: (id) => get<{ csv: string }>(`${ws(id)}/contacts/export`).then((r) => r.csv),
      importCsv: (id, csv, opts) =>
        post<ContactImportResult>(`${ws(id)}/contacts/import`, { csv, ...(opts?.dryRun ? { dryRun: true } : {}) }),
      duplicates: (id) => get<{ groups: Contact[][] }>(`${ws(id)}/contacts/duplicates`),
      merge: (id, keepId, mergeIds) => post<Contact>(`${ws(id)}/contacts/merge`, { keepId, mergeIds }),
      fields: (id) => get<ContactFieldDef[]>(`${ws(id)}/contacts/fields`),
      saveFields: (id, fields) => put<ContactFieldDef[]>(`${ws(id)}/contacts/fields`, { fields }),
    },
    groups: {
      list: (id) => get<ListResult<Group>>(`${ws(id)}/groups`),
      create: (id, input) => post<Group>(`${ws(id)}/groups`, input),
      update: (id, gid, input) => patch<Group>(`${ws(id)}/groups/${gid}`, input),
      remove: (id, gid) => del<void>(`${ws(id)}/groups/${gid}`),
      clearSynced: (id, channel) =>
        post<{ deleted: number }>(
          `${ws(id)}/groups/clear-synced${channel ? `?channel=${channel}` : ""}`,
          {},
        ),
      checkRules: async (id, gid) =>
        gid
          ? [await post<GroupRulesCheck>(`${ws(id)}/groups/${gid}/check-rules`, {})]
          : post<GroupRulesCheck[]>(`${ws(id)}/groups/check-rules`, {}),
      exclude: (id, ids, excluded) => post<{ updated: number }>(`${ws(id)}/groups/exclude`, { ids, excluded }),
      getVars: (id, gid) => get<Record<string, string>>(`${ws(id)}/groups/${gid}/vars`),
      setVars: (id, gid, vars) => put<Record<string, string>>(`${ws(id)}/groups/${gid}/vars`, vars),
      sendSettings: (id) => get<SendSettings>(`${ws(id)}/groups/send-settings`),
      saveSendSettings: (id, input) => put<SendSettings>(`${ws(id)}/groups/send-settings`, input),
    },
    social: {
      status: (id) => get<SocialStatus>(`${ws(id)}/social/status`),
      publish: (id, input) => post<{ results: SocialResult[] }>(`${ws(id)}/social/publish`, input),
      insights: (id, target, mediaId) =>
        get<SocialInsights>(
          `${ws(id)}/social/insights?target=${target}&id=${encodeURIComponent(mediaId)}`,
        ),
    },
    forms: {
      list: (id) => get<ListResult<Form>>(`${ws(id)}/forms`),
      create: (id, input) => post<Form>(`${ws(id)}/forms`, input),
      update: (id, fid, input) => patch<Form>(`${ws(id)}/forms/${fid}`, input),
      remove: (id, fid) => del<void>(`${ws(id)}/forms/${fid}`),
    },
    funnels: {
      list: (id) => get<ListResult<Funnel>>(`${ws(id)}/funnels`),
      create: (id, input) => post<Funnel>(`${ws(id)}/funnels`, input),
      update: (id, fid, input) => patch<Funnel>(`${ws(id)}/funnels/${fid}`, input),
      remove: (id, fid) => del<void>(`${ws(id)}/funnels/${fid}`),
    },
    affiliates: {
      list: (id) => get<ListResult<Affiliate>>(`${ws(id)}/affiliates`),
      create: (id, input) => post<Affiliate>(`${ws(id)}/affiliates`, input),
      update: (id, aid, input) => patch<Affiliate>(`${ws(id)}/affiliates/${aid}`, input),
      remove: (id, aid) => del<void>(`${ws(id)}/affiliates/${aid}`),
      convert: (id, aid, amount) =>
        post<Affiliate>(`${ws(id)}/affiliates/${aid}/convert`, { amount }),
      events: (id, aid) => get<AffiliateEvent[]>(`${ws(id)}/affiliates/${aid}/events`),
    },
    sequences: {
      list: (id) => get<ListResult<Sequence>>(`${ws(id)}/sequences`),
      create: (id, input) => post<Sequence>(`${ws(id)}/sequences`, input),
      update: (id, sid, input) => patch<Sequence>(`${ws(id)}/sequences/${sid}`, input),
      remove: (id, sid) => del<void>(`${ws(id)}/sequences/${sid}`),
      enroll: (id, sid, input) =>
        post<SequenceEnrollResult>(`${ws(id)}/sequences/${sid}/enroll`, input),
      enrollments: (id, sid) => get<SequenceEnrollment[]>(`${ws(id)}/sequences/${sid}/enrollments`),
      preview: (id, sid) => get<SequencePreviewStep[]>(`${ws(id)}/sequences/${sid}/preview`),
    },
    segments: {
      list: (id) => get<ListResult<Segment>>(`${ws(id)}/segments`),
      create: (id, input) => post<Segment>(`${ws(id)}/segments`, input),
      update: (id, sid, input) => patch<Segment>(`${ws(id)}/segments/${sid}`, input),
      remove: (id, sid) => del<void>(`${ws(id)}/segments/${sid}`),
      preview: (id, input) => post<SegmentPreview>(`${ws(id)}/segments/preview`, input),
      exportCsv: (id, sid) => get<{ csv: string }>(`${ws(id)}/segments/${sid}/export`).then((r) => r.csv),
      tagAll: (id, sid, input) => post<{ updated: number }>(`${ws(id)}/segments/${sid}/tags`, input),
    },
    inbox: {
      conversations: (id, query) => {
        const p = new URLSearchParams();
        if (query?.q) p.set("q", query.q);
        if (query?.channel) p.set("channel", query.channel);
        if (query?.status) p.set("status", query.status);
        if (query?.assignee) p.set("assignee", query.assignee);
        if (query?.waiting) p.set("waiting", "true");
        if (query?.limit) p.set("limit", String(query.limit));
        if (query?.cursor) p.set("cursor", query.cursor);
        const qs = p.toString();
        return get<ConversationPage>(`${ws(id)}/inbox/conversations${qs ? `?${qs}` : ""}`);
      },
      messages: (id, cid) => get<Message[]>(`${ws(id)}/inbox/conversations/${cid}/messages`),
      createConversation: (id, input) => post<Conversation>(`${ws(id)}/inbox/conversations`, input),
      sendMessage: (id, cid, input) =>
        post<Message>(`${ws(id)}/inbox/conversations/${cid}/messages`, input),
      setResolved: (id, cid, resolved) =>
        patch<Conversation>(`${ws(id)}/inbox/conversations/${cid}`, { resolved }),
      updateConversation: (id, cid, input) =>
        patch<Conversation>(`${ws(id)}/inbox/conversations/${cid}`, input),
      deleteConversation: (id, cid) => del<void>(`${ws(id)}/inbox/conversations/${cid}`),
      addNote: (id, cid, text) => post<Message>(`${ws(id)}/inbox/conversations/${cid}/notes`, { text }),
      quickReplies: (id) => get<QuickReply[]>(`${ws(id)}/inbox/quick-replies`),
      saveQuickReplies: (id, items) => put<QuickReply[]>(`${ws(id)}/inbox/quick-replies`, { items }),
      conversationContact: (id, cid) => get<{ contact: Contact | null }>(`${ws(id)}/inbox/conversations/${cid}/contact`),
      sendMedia: (id, cid, input) => {
        const form = new FormData();
        if (input.caption) form.set("caption", input.caption);
        if (input.voice) form.set("as", "voice");
        form.set("file", input.file, input.fileName);
        return post<Message>(`${ws(id)}/inbox/conversations/${cid}/media`, form);
      },
      pulse: (id) => get<InboxPulse>(`${ws(id)}/inbox/pulse`),
    },
    media: {
      folders: (id) => get<MediaFolder[]>(`${ws(id)}/media/folders`),
      createFolder: (id, input) => post<MediaFolder>(`${ws(id)}/media/folders`, input),
      assets: (id, query) => {
        const params = new URLSearchParams();
        if (query?.folderId) params.set("folderId", query.folderId);
        if (query?.q) params.set("q", query.q);
        if (query?.tag) params.set("tag", query.tag);
        const qs = params.toString();
        return get<ListResult<MediaAsset>>(`${ws(id)}/media/assets${qs ? `?${qs}` : ""}`);
      },
      tags: (id) => get<string[]>(`${ws(id)}/media/tags`),
      uploadSignature: (id, folder) =>
        get<MediaUploadSignature | null>(
          `${ws(id)}/media/upload-signature${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`,
        ),
      uploadImage: (id, image) => post<{ url: string }>(`${ws(id)}/media/upload-image`, { image }),
      uploadFile: (id, file, options) => {
        const form = new FormData();
        if (options?.library) form.set("library", "true");
        if (options?.folderId) form.set("folderId", options.folderId);
        form.set("file", file, file.name);
        return post<UploadFileResult>(`${ws(id)}/media/upload`, form);
      },
      createAsset: (id, input) => post<MediaAsset>(`${ws(id)}/media/assets`, input),
      updateAsset: (id, assetId, input) =>
        patch<MediaAsset>(`${ws(id)}/media/assets/${assetId}`, input),
      removeAsset: (id, assetId) => del<void>(`${ws(id)}/media/assets/${assetId}`),
    },
    templates: {
      list: (id) => get<ListResult<Template>>(`${ws(id)}/templates`),
      create: (id, input) => post<Template>(`${ws(id)}/templates`, input),
      update: (id, tid, input) => patch<Template>(`${ws(id)}/templates/${tid}`, input),
      remove: (id, tid) => del<void>(`${ws(id)}/templates/${tid}`),
      exportCsv: (id) => get<{ csv: string }>(`${ws(id)}/templates/export`).then((r) => r.csv),
      importCsv: (id, csv) => post<TemplateImportResult>(`${ws(id)}/templates/import`, { csv }),
    },
    automations: {
      list: (id) => get<ListResult<Automation>>(`${ws(id)}/automations`),
      create: (id, input) => post<Automation>(`${ws(id)}/automations`, input),
      update: (id, aid, input) => patch<Automation>(`${ws(id)}/automations/${aid}`, input),
      remove: (id, aid) => del<void>(`${ws(id)}/automations/${aid}`),
      run: (id, aid) =>
        post<{ triggered: boolean; runs: number }>(`${ws(id)}/automations/${aid}/run`, {}),
      test: (id, aid, input) =>
        post<AutomationTestResult>(`${ws(id)}/automations/${aid}/test`, input ?? {}),
      runs: (id, aid) => get<AutomationRun[]>(`${ws(id)}/automations/${aid}/runs`),
    },
    designs: {
      list: (id) => get<ListResult<Design>>(`${ws(id)}/designs`),
      get: (id, did) => get<Design | null>(`${ws(id)}/designs/${did}`),
      create: (id, input) => post<Design>(`${ws(id)}/designs`, input),
      update: (id, did, input) => patch<Design>(`${ws(id)}/designs/${did}`, input),
      remove: (id, did) => del<void>(`${ws(id)}/designs/${did}`),
    },
    analytics: {
      snapshot: (id, days) =>
        get<AnalyticsSnapshot | null>(`${ws(id)}/analytics${days ? `?days=${days}` : ""}`),
    },
    connections: {
      list: (id) => get<Connection[]>(`${ws(id)}/connections`),
      get: (id, cid) => get<Connection | null>(`${ws(id)}/connections/${cid}`),
      upsert: (id, input) => post<Connection>(`${ws(id)}/connections`, input),
      remove: (id, cid) => del<void>(`${ws(id)}/connections/${cid}`),
    },
    integrations: {
      catalog: (id) => get<Integration[]>(`${ws(id)}/integrations`),
      googleStatus: (id) => get<GoogleStatus>(`${ws(id)}/integrations/google/status`),
      googleAuthUrl: (id) =>
        get<{ url: string }>(`${ws(id)}/integrations/google/auth-url`).then((r) => r.url),
      googleDisconnect: (id) => del<void>(`${ws(id)}/integrations/google`),
      metaStatus: (id) => get<MetaConnectStatus>(`${ws(id)}/integrations/meta/status`),
      metaAuthUrl: (id) => get<{ url: string }>(`${ws(id)}/integrations/meta/auth-url`).then((r) => r.url),
      metaPages: (id, input) => post<MetaPage[]>(`${ws(id)}/integrations/meta/pages`, input),
      metaConnect: (id, input) => post<MetaPage>(`${ws(id)}/integrations/meta/connect`, input),
      metaCheck: (id) => post<MetaCheck>(`${ws(id)}/integrations/meta/check`, {}),
      credentials: (id) => get<Record<string, CredentialStatus>>(`${ws(id)}/credentials`),
      saveCredential: (id, provider, data) =>
        post<{ ok: boolean }>(`${ws(id)}/credentials/${provider}`, { data }).then(() => undefined),
      removeCredential: (id, provider) => del<void>(`${ws(id)}/credentials/${provider}`),
    },
    notifications: {
      list: (id) => get<Notification[]>(`${ws(id)}/notifications`),
      unreadCount: (id) =>
        get<{ count: number }>(`${ws(id)}/notifications/unread-count`).then((r) => r.count),
      markAllRead: (id) => post<{ updated: number }>(`${ws(id)}/notifications/read-all`, {}),
      markRead: (id, nid) => patch<unknown>(`${ws(id)}/notifications/${encodeURIComponent(nid)}/read`, {}).then(() => undefined),
    },
    payments: {
      vesRate: (id) => get<UsdtRate | null>(`${ws(id)}/payments/ves-rate`),
      methods: (id) => get<PaymentMethod[]>(`${ws(id)}/payments/methods`),
      createMethod: (id, input) => post<PaymentMethod>(`${ws(id)}/payments/methods`, input),
      updateMethod: (id, mid, input) => patch<PaymentMethod>(`${ws(id)}/payments/methods/${mid}`, input),
      removeMethod: (id, mid) => del<void>(`${ws(id)}/payments/methods/${mid}`),
      list: (id, filter) => {
        const q = new URLSearchParams();
        if (filter?.status) q.set("status", filter.status);
        if (filter?.contactId) q.set("contactId", filter.contactId);
        const qs = q.toString();
        return get<PaymentRequest[]>(`${ws(id)}/payments${qs ? `?${qs}` : ""}`);
      },
      create: (id, input) => post<PaymentRequest>(`${ws(id)}/payments`, input),
      update: (id, pid, input) => patch<PaymentRequest>(`${ws(id)}/payments/${pid}`, input),
      receipt: (id, pid) => blob(`${ws(id)}/payments/${encodeURIComponent(pid)}/receipt`),
    },
    reports: {
      weekly: (id) => get<WeeklyReportSummary[]>(`${ws(id)}/reports/weekly`),
      weeklyReport: (id, week) => get<WeeklyReport>(`${ws(id)}/reports/weekly/${encodeURIComponent(week)}`),
      currentWeek: (id) => get<WeeklyReport>(`${ws(id)}/reports/weekly/actual`),
      settings: (id) => get<WeeklyReportSettings>(`${ws(id)}/reports/weekly/settings`),
      updateSettings: (id, input) => put<WeeklyReportSettings>(`${ws(id)}/reports/weekly/settings`, input),
    },
    tasks: {
      list: (id) => get<Task[]>(`${ws(id)}/tasks`),
      create: (id, input) => post<Task>(`${ws(id)}/tasks`, input),
      update: (id, tid, input) => patch<Task>(`${ws(id)}/tasks/${tid}`, input),
      remove: (id, tid) => del<void>(`${ws(id)}/tasks/${tid}`),
    },
    team: {
      members: (id) => get<TeamMember[]>(`${ws(id)}/team/members`),
      roles: (id) => get<RoleDefinition[]>(`${ws(id)}/team/roles`),
      addMember: (id, input) => post<AddMemberResult>(`${ws(id)}/members`, input),
      removeMember: (id, userId) => del<void>(`${ws(id)}/members/${userId}`),
      invitations: (id) => get<TeamInvitation[]>(`${ws(id)}/members/invitations`),
      revokeInvitation: (id, invitationId) =>
        del<void>(`${ws(id)}/members/invitations/${invitationId}`),
      inviteLinks: (id) => get<InviteLink[]>(`${ws(id)}/members/invite-links`),
      createInviteLink: (id, input) => post<CreatedInviteLink>(`${ws(id)}/members/invite-links`, input),
      revokeInviteLink: (id, linkId) => del<void>(`${ws(id)}/members/invite-links/${linkId}`),
    },
    audit: { logs: (id) => get<AuditLogEntry[]>(`${ws(id)}/audit/logs`) },
    ai: {
      // Action endpoints require a provider (return 503 until configured).
      generateVariants: (id, input) =>
        post<{ tag: string; text: string }[]>(`${ws(id)}/ai/variants`, input),
      generateContentPlan: (id, input) =>
        post<AiContentPlanItem[]>(`${ws(id)}/ai/content-plan`, input),
      suggestHashtags: (id, input) =>
        post<{ hashtags: string[] }>(`${ws(id)}/ai/hashtags`, input).then((r) => r.hashtags),
      usage: (id) => get<AiUsage>(`${ws(id)}/ai/usage`),
      improve: (id, input) => post<{ text: string }>(`${ws(id)}/ai/improve`, input),
      generateImage: (id, input) => post<{ url: string }>(`${ws(id)}/ai/image`, input),
      recommendations: (id) => get<AiRecommendationsResult>(`${ws(id)}/ai/recommendations`),
      chat: (id, input) => post<{ reply: string }>(`${ws(id)}/ai/chat`, input),
    },
    messaging: {
      send: (id, input) => post<{ id: string }>(`${ws(id)}/messaging/send`, input),
    },
    billing: {
      status: (id) => get<BillingStatus>(`${ws(id)}/billing/status`),
      checkout: (id, input) => post<{ url: string }>(`${ws(id)}/billing/checkout`, input),
      portalUrl: (id, returnUrl) =>
        post<{ url: string | null }>(`${ws(id)}/billing/portal`, { returnUrl }).then((r) => r.url),
    },
  };
}
