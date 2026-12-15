import { WORKSPACES } from "../config/workspaces";
import { CHANGELOG_ENTRIES } from "../config/changelog";
import { PLANS } from "../config/plans";
import type { ListResult, Services } from "./interfaces";

/**
 * Empty adapters — Phase 1.
 *
 * Every method resolves to an empty result after a short simulated latency so
 * the UI can exercise its skeleton → empty-state flow honestly. No data is
 * invented. When the backend lands, replace this with an HTTP adapter that
 * fulfills the same `Services` contract.
 */

const LATENCY_MS = 450;

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS));
}

function emptyList<T>(): Promise<ListResult<T>> {
  return delay({ items: [], total: 0 });
}

/** Mutations are unavailable without a backend (demo mode). */
function notAvailable(): never {
  throw new Error("Acción no disponible en modo demo. Configura el backend (VITE_API_URL).");
}

export const emptyAdapters: Services = {
  workspaces: {
    list: () => delay([...WORKSPACES]),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
  },
  onboarding: {
    status: () =>
      delay({
        steps: [
          { key: "connect", done: false },
          { key: "audience", done: false },
          { key: "content", done: false },
          { key: "publish", done: false },
        ],
        completed: 0,
        total: 4,
        allDone: false,
        dismissed: false,
      }),
    dismiss: () => notAvailable(),
  },
  changelog: {
    status: () => delay({ lastSeenAt: null, unseenCount: CHANGELOG_ENTRIES.length }),
    markSeen: () => notAvailable(),
  },
  feedback: {
    submit: () => notAvailable(),
  },
  system: {
    // Demo mode: the API responds, but real dependency health is unknown.
    status: () =>
      delay({
        overall: "degraded",
        components: [
          { key: "api", name: "API", status: "operational" },
          { key: "database", name: "Base de datos", status: "unknown", detail: "Sin backend" },
          {
            key: "queue",
            name: "Procesamiento de trabajos",
            status: "unknown",
            detail: "Sin backend",
          },
        ],
        timestamp: new Date(0).toISOString(),
      }),
  },
  whatsapp: {
    status: () =>
      delay({
        status: "disconnected",
        provider: "baileys",
        number: null,
        lastConnectionAt: null,
        groupsCount: 0,
        contactsCount: 0,
      }),
    connect: () => notAvailable(),
    reconnect: () => notAvailable(),
    disconnect: () => notAvailable(),
    sync: () => notAvailable(),
    relink: () => notAvailable(),
    diagnose: () => notAvailable(),
    refreshNames: () => notAvailable(),
    lines: () => delay([]),
    addLine: () => notAvailable(),
    renameLine: () => notAvailable(),
    lineAction: () => notAvailable(),
    removeLine: () => notAvailable(),
  },
  pcAgent: {
    status: () =>
      delay({ online: false, lastSeenAt: null, hostname: null, facebook: false, instagram: false, pending: 0 }),
  },
  telegram: {
    status: () =>
      delay({
        status: "disconnected",
        provider: "mtproto",
        username: null,
        phone: null,
        lastConnectionAt: null,
        groupsCount: 0,
      }),
    connect: () => notAvailable(),
    reconnect: () => notAvailable(),
    disconnect: () => notAvailable(),
    sync: () => notAvailable(),
    submitPassword: () => notAvailable(),
    lines: () => delay([]),
    addLine: () => notAvailable(),
    renameLine: () => notAvailable(),
    lineAction: () => notAvailable(),
    linePassword: () => notAvailable(),
    removeLine: () => notAvailable(),
  },
  admin: {
    users: () => delay([]),
    workspaces: () => delay([]),
    logins: () => delay({ users: [], events: [] }),
    activity: () => delay({ since: new Date().toISOString(), sessions: [], failedLogins: 0 }),
    ping: () => delay(undefined),
    setMembership: () => notAvailable(),
    removeMembership: () => notAvailable(),
    access: () => delay([]),
    activate: () => notAvailable(),
    mailStatus: () => delay({ provider: "none" as const }),
    mailTest: () => notAvailable(),
    planPayments: () => delay([]),
    planPaymentReceipt: () => notAvailable(),
    approvePlanPayment: () => notAvailable(),
    rejectPlanPayment: () => notAvailable(),
    usdtRate: () => delay({ rate: null }),
    whatsappAlert: () => notAvailable(),
    whatsappAlertTest: () => notAvailable(),
  },
  brandLinks: {
    get: () => delay({ socialLinks: [], website: null }),
    set: () => notAvailable(),
  },
  products: {
    list: () => delay([]),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
  },
  publisher: {
    list: () => delay([]),
    decide: () => notAvailable(),
    setup: () => delay({ hasKey: false, keyHint: null, keyCreatedAt: null, lastUsedAt: null }),
    newKey: () => notAvailable(),
    removeKey: () => notAvailable(),
  },
  sampleData: {
    summary: () => delay({ present: false, counts: { contacts: 0, segments: 0, forms: 0, funnels: 0, sequences: 0, affiliates: 0, automations: 0 } }),
    remove: () => notAvailable(),
  },
  access: {
    overview: () => delay({ state: "unlimited", plan: { price: 0, currency: "USD", days: 30 }, plans: [], methods: [] }),
    pay: () => notAvailable(),
  },
  campaigns: {
    list: () => emptyList(),
    get: () => delay(null),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
    run: () => delay(null),
    activity: (_id, since) => delay({ since, runs: [], inbox: { received: 0, replied: 0, newChats: 0 } }),
    pause: () => notAvailable(),
    decideSend: () => notAvailable(),
    resume: () => notAvailable(),
    logs: () => delay([]),
    clearLogs: () => delay({ deleted: 0 }),
    exportCsv: () => delay(""),
    importCsv: () => notAvailable(),
    duplicate: () => notAvailable(),
    retryFailed: () => notAvailable(),
    pauseAll: () => notAvailable(),
  },
  posts: {
    list: () => emptyList(),
    today: () => delay([]),
    create: () => notAvailable(),
    update: () => notAvailable(),
    duplicate: () => notAvailable(),
    remove: () => notAvailable(),
  },
  calendar: {
    events: () => delay([]),
  },
  contacts: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
    notes: () => delay([]),
    addNote: () => notAvailable(),
    removeNote: () => notAvailable(),
    setOptOut: () => notAvailable(),
    exportCsv: () => delay(""),
    importCsv: () => notAvailable(),
    duplicates: () => delay({ groups: [] }),
    merge: () => notAvailable(),
    fields: () => delay([]),
    saveFields: () => notAvailable(),
  },
  groups: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
    clearSynced: () => delay({ deleted: 0 }),
    checkRules: () => delay([]),
    exclude: () => delay({ updated: 0 }),
    getVars: () => delay({}),
    setVars: () => notAvailable(),
    sendSettings: () => delay({ sendFrom: null, sendUntil: null, groupMaxPerDay: null }),
    saveSendSettings: () => notAvailable(),
  },
  social: {
    status: () => delay({ facebook: false, instagram: false }),
    publish: () => notAvailable(),
    insights: () => notAvailable(),
  },
  segments: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
    preview: () => delay({ count: 0, sample: [] }),
    exportCsv: () => delay(""),
    tagAll: () => notAvailable(),
  },
  forms: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
  },
  funnels: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
  },
  sequences: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
    enroll: () => notAvailable(),
    enrollments: () => delay([]),
    preview: () => delay([]),
  },
  affiliates: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
    convert: () => notAvailable(),
    events: () => delay([]),
  },
  inbox: {
    conversations: () => emptyList(),
    messages: () => delay([]),
    createConversation: () => notAvailable(),
    sendMessage: () => notAvailable(),
    setResolved: () => notAvailable(),
    updateConversation: () => notAvailable(),
    deleteConversation: () => notAvailable(),
    addNote: () => notAvailable(),
    quickReplies: () => delay([]),
    saveQuickReplies: () => notAvailable(),
    conversationContact: () => delay({ contact: null }),
    sendMedia: () => notAvailable(),
    pulse: () => delay({ unread: 0, latest: null }),
  },
  push: {
    key: () => notAvailable(),
    subscribe: () => notAvailable(),
    unsubscribe: () => delay({ ok: true as const }),
    devices: () => delay({ devices: [] }),
    test: () => notAvailable(),
  },
  media: {
    folders: () => delay([]),
    createFolder: () => notAvailable(),
    assets: () => emptyList(),
    tags: () => delay([]),
    uploadSignature: () => delay(null),
    uploadImage: () => notAvailable(),
    uploadFile: () => notAvailable(),
    createAsset: () => notAvailable(),
    updateAsset: () => notAvailable(),
    removeAsset: () => notAvailable(),
  },
  templates: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
    exportCsv: () => delay(""),
    importCsv: () => notAvailable(),
  },
  automations: {
    list: () => emptyList(),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
    run: () => notAvailable(),
    test: () => delay({ steps: [], error: "Demo: conecta el backend para probar flujos." }),
    runs: () => delay([]),
  },
  designs: {
    list: () => emptyList(),
    get: () => delay(null),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
  },
  analytics: {
    snapshot: () => delay(null),
  },
  connections: {
    list: () => delay([]),
    get: () => delay(null),
    upsert: () => notAvailable(),
    remove: () => notAvailable(),
  },
  integrations: {
    catalog: () => delay([]),
    googleStatus: () => delay({ configured: false, connected: false, email: null }),
    googleAuthUrl: () => notAvailable(),
    googleDisconnect: () => notAvailable(),
    metaStatus: () => delay({ oauth: false, facebook: null, instagram: null }),
    metaAuthUrl: () => notAvailable(),
    metaPages: () => notAvailable(),
    metaConnect: () => notAvailable(),
    metaCheck: () => notAvailable(),
    credentials: () => delay({}),
    saveCredential: () => notAvailable(),
    removeCredential: () => notAvailable(),
  },
  notifications: {
    list: () => delay([]),
    unreadCount: () => delay(0),
    markAllRead: () => delay({ updated: 0 }),
    markRead: () => delay(undefined),
  },
  payments: {
    vesRate: async () => null,
    methods: () => delay([]),
    createMethod: () => notAvailable(),
    updateMethod: () => notAvailable(),
    removeMethod: () => notAvailable(),
    list: () => delay([]),
    create: () => notAvailable(),
    update: () => notAvailable(),
    receipt: () => notAvailable(),
  },
  reports: {
    weekly: () => delay([]),
    weeklyReport: () => notAvailable(),
    currentWeek: () => notAvailable(),
    settings: () => delay({ timeZone: "UTC" }),
    updateSettings: () => notAvailable(),
  },
  tasks: {
    list: () => delay([]),
    create: () => notAvailable(),
    update: () => notAvailable(),
    remove: () => notAvailable(),
  },
  team: {
    members: () => delay([]),
    roles: () => delay([]),
    addMember: () => notAvailable(),
    removeMember: () => notAvailable(),
    invitations: () => delay([]),
    revokeInvitation: () => notAvailable(),
    inviteLinks: () => delay([]),
    createInviteLink: () => notAvailable(),
    revokeInviteLink: () => notAvailable(),
  },
  audit: {
    logs: () => delay([]),
  },
  ai: {
    generateVariants: () => delay([]),
    generateContentPlan: () => delay([]),
    suggestHashtags: () => delay([]),
    generateImage: () => notAvailable(),
    chat: () => notAvailable(),
    usage: () =>
      delay({
        period: "",
        calls: 0,
        tokens: 0,
        quota: PLANS.free.limits.aiCallsPerMonth,
        planId: "free",
        planName: PLANS.free.name,
      }),
    improve: () => notAvailable(),
    recommendations: () =>
      delay({
        recommendations: [],
        times: { sampleSize: 0, topDay: null, topHour: null, byDay: [] },
        aiConfigured: false,
      }),
  },
  messaging: {
    send: () => notAvailable(),
  },
  billing: {
    status: () =>
      delay({
        configured: false,
        customer: false,
        subscriptionStatus: null,
        priceId: null,
        planId: "free",
        planName: PLANS.free.name,
        limits: PLANS.free.limits,
        usage: { contacts: 0, campaigns: 0, teamMembers: 0, aiCalls: 0 },
      }),
    checkout: () => notAvailable(),
    portalUrl: () => delay(null),
  },
};
