import * as React from "react";
import { Loader2, Paperclip, Sparkles, X } from "lucide-react";
import {
  CAMPAIGN_STATUSES,
  CURRENCY_LABEL,
  GROUP_COUNTRIES,
  campaignFooter,
  effectiveHours,
  groupPostingProblems,
  mentionAllBlocker,
  messageMentionsAll,
  isValidPrice,
  priceForGroup,
  usesPriceVar,
  withFooter,
  type Campaign,
  type CampaignAttachment,
  type CampaignItem,
  type CampaignStatus,
  type ChannelId,
} from "@nv/domain";

import { cn } from "@/lib/utils";
import { filterGroups, groupCategories, groupStatus } from "@/lib/groups";
import { dateRangeLabel, formatTime12h } from "@/lib/schedule";
import {
  useCreateCampaign,
  useGenerateVariants,
  useUpdateCampaign,
  useUploadCampaignAttachment,
} from "@/hooks/use-domain-mutations";
import {
  useBrandLinks,
  useCampaigns,
  useGroups,
  useProducts,
  useSendSettings,
  useTemplates,
} from "@/hooks/use-domain-data";
import { productMessage } from "@/lib/products";
import {
  CAMPAIGN_STATUS_LABEL,
  campaignCategories,
  campaignReadyProblems,
  groupsOutsideHours,
  previewCountries,
  scheduleClashes,
} from "@/lib/campaigns";
import { FormDialog, errorMessage } from "./form-dialog";
import { ContentPreview } from "./content-preview";
import { AiFlyerButton } from "./ai-flyer-button";
import { AttachmentRows, LibraryPickerButton } from "./attachment-tools";
import { CampaignSenders, groupLineAllowed, useLineNames } from "./campaign-senders";
import { CampaignItemsEditor } from "./campaign-items-editor";
import { SendWindowField } from "./campaign-send-window";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandTimeZone } from "@/components/common/brand-time-zone";
import { Textarea } from "@/components/ui/textarea";
import { TimePicker12h } from "@/components/ui/time-picker";

type ScheduleType = "once" | "daily" | "weekly";

const SCHEDULE_OPTIONS: { id: ScheduleType; label: string }[] = [
  { id: "once", label: "Una vez" },
  { id: "daily", label: "Diario" },
  { id: "weekly", label: "Semanal" },
];

const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

const IG_FORMATS: { id: string; label: string }[] = [
  { id: "feed", label: "Feed" },
  { id: "reel", label: "Reel" },
  { id: "story", label: "Historia" },
  { id: "carousel", label: "Carrusel" },
];

const selectClass =
  "flex h-9 w-full rounded-lg border border-line-soft bg-panel-raised px-3 text-sm text-ink focus-visible:border-brand/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/25";

/** Small titled divider to break the long form into scannable sections. */
function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-ink-faint text-[11px] font-semibold uppercase tracking-wide">{children}</h3>
  );
}

/** Convert an ISO datetime to the value a <input type="datetime-local"> expects. */
function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

export function CampaignFormDialog({
  open,
  onOpenChange,
  campaign,
  draft,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  campaign?: Campaign | null;
  /** Prefill for a new campaign (e.g. «Crear campaña» from a Tienda product). */
  draft?: Pick<Campaign, "name" | "message" | "prices" | "attachments"> | null;
}) {
  const isEdit = Boolean(campaign);
  const create = useCreateCampaign();
  const update = useUpdateCampaign();
  const upload = useUploadCampaignAttachment();
  const groups = useGroups();
  const templates = useTemplates();
  const campaigns = useCampaigns({ enabled: open });
  const brandLinks = useBrandLinks();
  const products = useProducts({ enabled: open });
  const generate = useGenerateVariants();
  const pending = create.isPending || update.isPending;
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [name, setName] = React.useState("");
  const [status, setStatus] = React.useState<CampaignStatus>("borrador");
  // Only a status the user picked is sent; otherwise the server infers it
  // (a campaign with a schedule becomes «programada»).
  const [statusTouched, setStatusTouched] = React.useState(false);
  const [category, setCategory] = React.useState("");
  const allCampaigns = useCampaigns();
  const categoryOptions = React.useMemo(
    () => campaignCategories(allCampaigns.data?.items ?? []),
    [allCampaigns.data],
  );
  const [progress, setProgress] = React.useState(0);
  const [message, setMessage] = React.useState("");
  const [scheduleType, setScheduleType] = React.useState<ScheduleType>("once");
  const [dateTime, setDateTime] = React.useState(""); // once → datetime-local
  const [time, setTime] = React.useState(""); // daily/weekly → the time being added
  const [scheduleTimes, setScheduleTimes] = React.useState<string[]>([]); // daily/weekly → HH:MM[]
  const [scheduleDays, setScheduleDays] = React.useState<number[]>([]);
  const [startDate, setStartDate] = React.useState(""); // daily/weekly → "YYYY-MM-DD"
  const [endDate, setEndDate] = React.useState("");
  // «Horario recomendado»: start of the campaign's own 3-hour slot (null = none).
  const [sendWindow, setSendWindow] = React.useState<string | null>(null);
  const [targetGroups, setTargetGroups] = React.useState<string[]>([]);
  const [groupQuery, setGroupQuery] = React.useState("");
  const [groupCategory, setGroupCategory] = React.useState("");
  const [fb, setFb] = React.useState(false);
  const [ig, setIg] = React.useState(false);
  const [postToWaStatus, setPostToWaStatus] = React.useState(false);
  const [rotateAttachments, setRotateAttachments] = React.useState(false);
  const [socialFormat, setSocialFormat] = React.useState("feed");
  const [attachments, setAttachments] = React.useState<CampaignAttachment[]>([]);
  const [prices, setPrices] = React.useState<Record<string, string>>({});
  const [addFooter, setAddFooter] = React.useState(true);
  const [mentionAll, setMentionAll] = React.useState(false);
  const [ignoreGroupRules, setIgnoreGroupRules] = React.useState(false);
  // «Ver como»: preview the message as a group of this country sees it ("" = auto).
  const [previewCountry, setPreviewCountry] = React.useState<string | null>(null);
  const [waLines, setWaLines] = React.useState<number[]>([]);
  const [tgLines, setTgLines] = React.useState<number[]>([]);
  const [items, setItems] = React.useState<CampaignItem[]>([]);
  // «Enviar por lotes»: N groups, then a pause of M minutes ("" = off).
  const [batchSize, setBatchSize] = React.useState("");
  const [batchPauseMin, setBatchPauseMin] = React.useState("10");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const type = campaign?.scheduleType ?? "once";
    setName(campaign?.name ?? draft?.name ?? "");
    setStatus(campaign?.status ?? "borrador");
    setStatusTouched(false);
    setCategory(campaign?.category ?? "");
    setProgress(campaign?.progress ?? 0);
    setMessage(campaign?.message ?? draft?.message ?? "");
    setScheduleType(type);
    setDateTime(type === "once" ? isoToLocalInput(campaign?.scheduleAt) : "");
    setTime("20:00"); // default the picker to 8:00 PM, ready to add
    setScheduleTimes(
      type === "once"
        ? []
        : campaign?.scheduleTimes?.length
          ? campaign.scheduleTimes
          : campaign?.scheduleAt
            ? [campaign.scheduleAt]
            : [],
    );
    setScheduleDays(campaign?.scheduleDays ?? []);
    setStartDate(campaign?.startDate ?? "");
    setEndDate(campaign?.endDate ?? "");
    setSendWindow(campaign?.sendWindow ?? null);
    setTargetGroups(campaign?.targetGroups ?? []);
    setFb(campaign?.channels?.includes("fb") ?? false);
    setIg(campaign?.channels?.includes("ig") ?? false);
    setPostToWaStatus(campaign?.postToWaStatus ?? false);
    setRotateAttachments(campaign?.rotateAttachments ?? false);
    setSocialFormat(campaign?.socialFormat ?? "feed");
    setAttachments(campaign?.attachments ?? draft?.attachments ?? []);
    setPrices(campaign?.prices ?? draft?.prices ?? {});
    setAddFooter(campaign?.addFooter ?? true);
    setMentionAll(campaign?.mentionAll ?? false);
    setIgnoreGroupRules(campaign?.ignoreGroupRules ?? false);
    setWaLines(campaign?.waLines ?? []);
    setTgLines(campaign?.tgLines ?? []);
    setItems(campaign?.items ?? []);
    setBatchSize(campaign?.batchSize ? String(campaign.batchSize) : "");
    setBatchPauseMin(String(campaign?.batchPauseMin ?? 10));
    setError(null);
    // Reset only when the dialog opens or switches campaign: the list refreshes
    // in the background, and a new copy of the same campaign must not wipe
    // what the user is editing (it reverted «borrador» to «programada»).
  }, [open, campaign?.id, draft]);

  /** Fill the message, prices and photo from a Tienda product. */
  function fillFromProduct(id: string) {
    const p = products.data?.find((x) => x.id === id);
    if (!p) return;
    setMessage(productMessage(p));
    setPrices(p.prices);
    if (!name.trim()) setName(p.name);
    const cover = p.images[0];
    if (cover && !attachments.some((a) => a.url === cover.url))
      setAttachments((prev) => [cover, ...prev]);
  }

  async function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // allow re-picking the same file
    for (const file of files) {
      try {
        const att = await upload.mutateAsync(file);
        setAttachments((prev) => [...prev, att]);
      } catch {
        /* toast handled in the hook */
      }
    }
  }

  function removeAttachment(index: number) {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  }

  async function generateWithAI() {
    const brief = message.trim() || name.trim();
    if (!brief) {
      setError("Escribe un tema o el nombre de la campaña para generar con IA.");
      return;
    }
    setError(null);
    try {
      const variants = await generate.mutateAsync({
        prompt: brief,
        channel: "wa",
        tone: "cercano",
      });
      if (variants[0]?.text) setMessage(variants[0].text);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo generar con IA.");
    }
  }

  function toggleDay(day: number) {
    setScheduleDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  function toggleGroup(id: string) {
    setTargetGroups((prev) => (prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]));
  }

  function addTime() {
    const t = time.trim();
    if (!t) return;
    // Keep the picker on the last value so adding several nearby times is quick.
    setScheduleTimes((prev) => (prev.includes(t) ? prev : [...prev, t].sort()));
  }
  function removeTime(t: string) {
    setScheduleTimes((prev) => prev.filter((x) => x !== t));
  }

  function submit() {
    setError(null);
    if (!name.trim()) {
      setError("Ponle un nombre a la campaña.");
      return;
    }
    const badPrice = Object.entries(prices).find(([, v]) => !isValidPrice(v));
    if (badPrice) {
      setError(
        `El precio en ${badPrice[0]} no es válido: escribe solo un número mayor o igual a 0, por ejemplo 6.50.`,
      );
      return;
    }

    const emptyItem = items.find((it) => !it.text.trim() && !(it.attachments ?? []).length);
    if (emptyItem) {
      setError(`«${emptyItem.name}» no tiene texto ni imagen: complétalo o quítalo.`);
      return;
    }

    const channels: ChannelId[] = [];
    const selected = (groups.data?.items ?? []).filter((g) => targetGroups.includes(g.id));
    if (selected.length > 0 && !selected.some((g) => groupLineAllowed(g, waLines, tgLines))) {
      setError("Ninguno de los grupos elegidos es de los números que elegiste en «Enviar desde».");
      return;
    }
    if (selected.some((g) => g.channel === "wa")) channels.push("wa");
    if (selected.some((g) => g.channel === "tg")) channels.push("tg");
    if (fb) channels.push("fb");
    if (ig) channels.push("ig");

    // Use the added times; if none were added, fall back to the one shown in the
    // picker so a single time still works even without pressing "Agregar".
    const times =
      scheduleType === "once"
        ? []
        : scheduleTimes.length
          ? [...scheduleTimes].sort()
          : time.trim()
            ? [time.trim()]
            : [];

    const scheduleAt =
      scheduleType === "once"
        ? dateTime
          ? new Date(dateTime).toISOString()
          : undefined
        : times[0] || undefined;

    const input = {
      name: name.trim(),
      ...(statusTouched || (campaign && campaign.status !== "borrador") ? { status } : {}),
      progress,
      category: category.trim() || null,
      channels,
      message: message.trim() || undefined,
      scheduleType,
      scheduleAt,
      scheduleTimes: scheduleType === "once" ? undefined : times,
      scheduleDays: scheduleType === "weekly" ? scheduleDays : undefined,
      // «Desde / hasta» only applies to daily/weekly; null clears it.
      startDate: scheduleType === "once" ? null : startDate || null,
      endDate: scheduleType === "once" ? null : endDate || null,
      sendWindow: scheduleType === "once" ? null : sendWindow,
      targetGroups,
      attachments,
      socialFormat: ig ? socialFormat : undefined,
      postToWaStatus,
      rotateAttachments,
      prices: Object.fromEntries(Object.entries(prices).filter(([, v]) => v.trim())),
      addFooter,
      mentionAll,
      ignoreGroupRules,
      waLines,
      tgLines,
      batchSize: batchSize.trim() ? Number(batchSize) : null,
      batchPauseMin: batchSize.trim() ? Number(batchPauseMin) || 10 : null,
      items: items.map((it) => ({
        ...it,
        name: it.name.trim() || "Producto",
        text: it.text.trim(),
      })),
      ...(campaign?.accent ? { accent: campaign.accent } : {}),
    };

    // Same checks as the server, before sending: a scheduled campaign needs
    // content, somewhere to go and (for «una vez») a future date.
    const sentStatus = input.status;
    const hasSchedule = scheduleType === "once" ? Boolean(scheduleAt) : times.length > 0;
    const finalStatus =
      sentStatus ?? (hasSchedule ? "programada" : (campaign?.status ?? "borrador"));
    if (finalStatus === "programada" || finalStatus === "activa") {
      const problems = campaignReadyProblems({
        message,
        attachments: attachments.length + items.length,
        targets: targetGroups.length,
        social: fb || ig,
        postToWaStatus,
        scheduleType,
        dateTime,
      });
      if (problems.length) {
        setError(`${problems.join(" ")} O guárdala como «Borrador».`);
        return;
      }
    }

    const opts = {
      onSuccess: () => onOpenChange(false),
      onError: (err: unknown) => setError(errorMessage(err)),
    };
    if (campaign) update.mutate({ id: campaign.id, input }, opts);
    else create.mutate(input, opts);
  }

  const groupItems = groups.data?.items ?? [];
  const groupCats = groupCategories(groupItems);
  // Groups a campaign can use come first; kept-out and rule-blocked ones go last.
  const visibleGroups = filterGroups(groupItems, { q: groupQuery, category: groupCategory }).sort(
    (a, b) => Number(groupStatus(a).status !== "apto") - Number(groupStatus(b).status !== "apto"),
  );
  const selectedGroups = groupItems.filter((g) => targetGroups.includes(g.id));
  const lineNames = useLineNames();
  /** Badge with the number/account a group belongs to, when the brand has several. */
  const lineBadge = (g: (typeof groupItems)[number]) => {
    const many = g.channel === "tg" ? lineNames.tgCount > 1 : lineNames.waCount > 1;
    if (!many) return null;
    const l = (g.channel === "tg" ? lineNames.tg : lineNames.wa).get(g.line ?? 1);
    return l?.name ?? `${g.channel === "tg" ? "Cuenta" : "Número"} ${g.line ?? 1}`;
  };
  const offLine = selectedGroups.filter((g) => !groupLineAllowed(g, waLines, tgLines));

  /** Choose senders; ticked groups of numbers no longer chosen are unticked. */
  function onSendersChange(next: { wa: number[]; tg: number[] }) {
    setWaLines(next.wa);
    setTgLines(next.tg);
    setTargetGroups((prev) =>
      prev.filter((id) => {
        const g = groupItems.find((x) => x.id === id);
        return !g || groupLineAllowed(g, next.wa, next.tg);
      }),
    );
  }
  const hasWaGroup = selectedGroups.some((g) => g.channel === "wa");
  const hasTgGroup = selectedGroups.some((g) => g.channel === "tg");

  const hasImage = attachments.some((a) => a.url);
  /** Why this campaign as written cannot go to `g` (empty = it can). */
  const groupProblems = (g: (typeof groupItems)[number]) =>
    groupPostingProblems(g, { hasImage, prices, usesPrice: usesPriceVar(message), ignoreRules: ignoreGroupRules });
  // Currencies the chosen groups need, plus any price already typed.
  const neededCurrencies = [
    ...new Set([
      ...selectedGroups
        .map((g) => GROUP_COUNTRIES[g.detectedCountry ?? g.country ?? ""]?.currency)
        .filter((c): c is string => Boolean(c)),
      ...Object.keys(prices),
    ]),
  ];
  const noCountry = selectedGroups.filter((g) => !(g.detectedCountry ?? g.country)).length;
  const blocked = selectedGroups.filter((g) => groupProblems(g).length > 0);
  const footer = campaignFooter(brandLinks.data ?? {});
  // The preview shows the first chosen group: its price, and the footer if on.
  const countryOptions = previewCountries(selectedGroups, GROUP_COUNTRIES);
  const countryOf = (g: (typeof selectedGroups)[number]) => {
    const c = g.detectedCountry ?? g.country ?? "";
    return c && GROUP_COUNTRIES[c] ? c : "";
  };
  const inCountry =
    previewCountry !== null && countryOptions.some((o) => o.code === previewCountry)
      ? selectedGroups.filter((g) => countryOf(g) === previewCountry)
      : selectedGroups;
  const previewGroup = inCountry.find((g) => groupProblems(g).length === 0) ?? inCountry[0];
  const previewPrice = previewGroup ? priceForGroup(previewGroup, prices) : "";
  const previewText = previewPrice
    ? message.replace(/\{\{\s*precio\s*\}\}/g, previewPrice)
    : message;
  const previewMessage = addFooter && previewGroup ? withFooter(previewText, footer) : previewText;
  const otherCampaigns = (campaigns.data?.items ?? []).filter(
    (c) => c.id !== campaign?.id && (c.targetGroups?.length ?? 0) > 0,
  );

  // Another scheduled campaign hitting the same groups within 15 minutes.
  const clashes = scheduleClashes(
    {
      id: campaign?.id,
      scheduleType,
      scheduleAt: scheduleType === "once" && dateTime ? new Date(dateTime).toISOString() : null,
      scheduleTimes:
        scheduleType === "once" ? [] : scheduleTimes.length ? scheduleTimes : time ? [time] : [],
      scheduleDays,
      targetGroups,
    },
    campaigns.data?.items ?? [],
  );

  // Groups whose sending hours don't include the chosen time (they wait).
  const sendSettings = useSendSettings();
  const chosenTimes =
    scheduleType === "once"
      ? dateTime
        ? [dateTime.slice(11, 16)]
        : []
      : scheduleTimes.length
        ? scheduleTimes
        : time
          ? [time]
          : [];
  // «Ignorar reglas»: hours don't hold the campaign back, so nothing to warn about.
  const outsideHours = ignoreGroupRules
    ? []
    : groupsOutsideHours(
        chosenTimes,
        groupItems.filter((g) => targetGroups.includes(g.id)),
        sendSettings.data,
      );

  function takeGroupsFrom(id: string) {
    const src = otherCampaigns.find((c) => c.id === id);
    if (!src) return;
    const known = new Set(groupItems.map((g) => g.id));
    setTargetGroups((src.targetGroups ?? []).filter((gid) => known.has(gid)));
  }

  function setAllVisible(selected: boolean) {
    // «Seleccionar» skips groups kept out or whose rules forbid posting.
    const visibleIds = visibleGroups
      .filter(
        (g) =>
          !selected || (groupStatus(g).status === "apto" && groupLineAllowed(g, waLines, tgLines)),
      )
      .map((g) => g.id);
    setTargetGroups((prev) =>
      selected
        ? Array.from(new Set([...prev, ...visibleIds]))
        : prev.filter((id) => !visibleIds.includes(id)),
    );
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? "Editar campaña" : "Nueva campaña"}
      description={isEdit ? "Actualiza la campaña." : "Planifica una campaña omnicanal."}
      onSubmit={submit}
      pending={pending}
      error={error}
      size="2xl"
      submitLabel={isEdit ? "Guardar cambios" : "Crear campaña"}
    >
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* ── Columna izquierda: edición ─────────────────────────────── */}
        <div className="min-w-0 space-y-6">
          {/* Sección: Contenido */}
          <section className="space-y-4">
            <SectionHeader>Contenido</SectionHeader>

            <div className="space-y-1.5">
              <Label htmlFor="cp-name">Nombre</Label>
              <Input id="cp-name" required value={name} onChange={(e) => setName(e.target.value)} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-status">Estado</Label>
                <select
                  id="cp-status"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as CampaignStatus);
                    setStatusTouched(true);
                  }}
                  className={selectClass}
                >
                  {CAMPAIGN_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {CAMPAIGN_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cp-category">Categoría</Label>
                <Input
                  id="cp-category"
                  data-testid="campaign-category"
                  list="cp-category-options"
                  maxLength={40}
                  placeholder="Ej.: Halloween"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                />
                <datalist id="cp-category-options">
                  {categoryOptions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="cp-message">Mensaje</Label>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {(products.data?.length ?? 0) > 0 ? (
                    <select
                      aria-label="Usar producto de la Tienda"
                      value=""
                      onChange={(e) => fillFromProduct(e.target.value)}
                      className="border-line-soft bg-panel-raised text-ink-muted h-7 max-w-[11rem] rounded-md border px-2 text-xs"
                    >
                      <option value="">Usar producto…</option>
                      {products.data
                        ?.filter((p) => p.active)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                  ) : null}
                  {(templates.data?.items.length ?? 0) > 0 ? (
                    <select
                      aria-label="Usar plantilla"
                      defaultValue=""
                      onChange={(e) => {
                        const t = templates.data?.items.find((x) => x.id === e.target.value);
                        if (t) setMessage(t.body);
                        e.target.value = "";
                      }}
                      className="border-line-soft bg-panel-raised text-ink-muted h-7 rounded-md border px-2 text-xs"
                    >
                      <option value="">Usar plantilla…</option>
                      {templates.data?.items.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <button
                    type="button"
                    onClick={generateWithAI}
                    disabled={generate.isPending}
                    className="border-line-soft text-ink-muted hover:border-brand/60 hover:text-ink inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors disabled:opacity-60"
                    title="Generar el mensaje con IA (usa el texto o el nombre como tema)"
                  >
                    {generate.isPending ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="size-3.5" />
                    )}
                    IA
                  </button>
                </div>
              </div>
              <Textarea
                id="cp-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Hola {{grupo}}, tu cita es el {{fecha}} a las {{hora}}."
              />
              <p className="text-ink-faint text-[11px]">
                Variables disponibles: <code className="text-ink-muted">{"{{grupo}}"}</code>{" "}
                <code className="text-ink-muted">{"{{fecha}}"}</code>{" "}
                <code className="text-ink-muted">{"{{hora}}"}</code>{" "}
                <code className="text-ink-muted">{"{{precio}}"}</code> (en la moneda de cada grupo){" "}
                <code className="text-ink-muted">{"{{dia}}"}</code>{" "}
                <code className="text-ink-muted">{"{{saludo}}"}</code> (buenos días/tardes/noches){" "}
                <code className="text-ink-muted">{"{{nombre_marca}}"}</code>. Para variar el texto
                en cada grupo escribe opciones entre llaves:{" "}
                <code className="text-ink-muted">{"{Hola|Buenas|Qué tal}"}</code>.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Adjuntos</Label>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                className="hidden"
                onChange={onPickFiles}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={upload.isPending}
                className="border-line-soft bg-panel-raised text-ink-muted hover:border-line-bright flex w-full items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs transition-colors disabled:opacity-60"
              >
                {upload.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Paperclip className="size-4" />
                )}
                {upload.isPending ? "Subiendo…" : "Subir imagen, video o documento"}
              </button>
              <LibraryPickerButton onPick={(att) => setAttachments((prev) => [...prev, att])} />
              <AiFlyerButton
                defaultPrompt={message.trim() || name.trim()}
                onGenerated={(att) => setAttachments((prev) => [...prev, att])}
              />
              <AttachmentRows attachments={attachments} onRemove={removeAttachment} />
              <p className="text-ink-faint text-[11px]">
                El primero se envía por WhatsApp; para carrusel de Instagram sube varios.
              </p>
              {attachments.length > 1 ? (
                <label className="border-line-soft bg-panel-raised flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={rotateAttachments}
                    onChange={(e) => setRotateAttachments(e.target.checked)}
                    className="border-line-strong accent-brand mt-0.5 size-4 rounded"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="text-ink block text-sm">Rotar imágenes en cada envío</span>
                    <span className="text-ink-faint block text-[11px]">
                      Cada envío (WhatsApp/Telegram/Estado) usa la siguiente imagen por turnos, en
                      vez de siempre la primera. Ideal para campañas diarias.
                    </span>
                  </span>
                </label>
              ) : null}
            </div>
            <CampaignItemsEditor items={items} onChange={setItems} />
          </section>

          {/* Sección: Programación */}
          <section className="border-line-soft space-y-4 border-t pt-5">
            <SectionHeader>Programación</SectionHeader>
            {clashes.length > 0 ? (
              <p
                data-testid="schedule-clash"
                className="border-state-warning/40 bg-state-warning/10 text-ink rounded-lg border px-3 py-2 text-xs"
              >
                A esa hora (±15 min) ya sale{clashes.length > 1 ? "n" : ""}{" "}
                {clashes
                  .slice(0, 3)
                  .map(
                    (c) =>
                      `«${c.name}» en ${c.groups} ${c.groups === 1 ? "grupo" : "grupos"} de los mismos`,
                  )
                  .join(", ")}
                . Esos grupos recibirían dos mensajes casi juntos: cambia la hora o los grupos.
              </p>
            ) : null}
            {outsideHours.length > 0 ? (
              <p
                data-testid="outside-hours"
                className="border-line-soft bg-panel-raised text-ink-muted rounded-lg border px-3 py-2 text-xs"
              >
                {outsideHours.length === 1 ? "1 grupo" : `${outsideHours.length} grupos`} no{" "}
                {outsideHours.length === 1 ? "recibe" : "reciben"} mensajes a las {outsideHours[0]!.time} (
                {outsideHours
                  .slice(0, 3)
                  .map((g) => `«${g.name}»: ${g.hours}`)
                  .join(", ")}
                {outsideHours.length > 3 ? "…" : ""}). Lo recibirán cuando se abra su horario.
              </p>
            ) : null}
            <div className="space-y-1.5">
              <div className="flex flex-wrap gap-1.5">
                {SCHEDULE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setScheduleType(opt.id)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs transition-colors",
                      scheduleType === opt.id
                        ? "border-brand/60 bg-brand/10 text-ink"
                        : "border-line-soft text-ink-muted hover:border-line-bright",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {scheduleType === "once" ? (
                <>
                  <Input
                    type="datetime-local"
                    aria-label="Fecha y hora de envío"
                    min={isoToLocalInput(new Date().toISOString())}
                    value={dateTime}
                    onChange={(e) => setDateTime(e.target.value)}
                  />
                  {dateTime && new Date(dateTime).getTime() < Date.now() - 60_000 ? (
                    <p className="text-state-danger text-[11px]">
                      Esa fecha ya pasó: elige una fecha futura o guárdala como borrador.
                    </p>
                  ) : dateTime ? (
                    <p className="text-ink-faint text-[11px]">
                      Se enviará a las {formatTime12h(dateTime)}.
                    </p>
                  ) : null}
                </>
              ) : (
                <div className="space-y-2">
                  {scheduleType === "weekly" ? (
                    <div className="flex flex-wrap gap-1.5">
                      {WEEKDAYS.map((label, day) => (
                        <button
                          key={day}
                          type="button"
                          onClick={() => toggleDay(day)}
                          className={cn(
                            "rounded-full border px-2.5 py-1 text-xs transition-colors",
                            scheduleDays.includes(day)
                              ? "border-brand/60 bg-brand/10 text-ink"
                              : "border-line-soft text-ink-muted hover:border-line-bright",
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <SendWindowField
                    value={sendWindow}
                    times={scheduleTimes}
                    days={scheduleType === "weekly" ? scheduleDays : [0, 1, 2, 3, 4, 5, 6]}
                    others={allCampaigns.data?.items ?? []}
                    excludeId={campaign?.id ?? null}
                    hours={effectiveHours({}, sendSettings.data ?? {})}
                    onChange={(w, t) => {
                      setSendWindow(w);
                      setScheduleTimes(t);
                    }}
                  />
                  {sendWindow ? null : (
                  <div className="space-y-1.5">
                    <Label className="text-ink-muted text-xs">
                      Horas de envío (puedes agregar varias)
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <TimePicker12h value={time} onChange={setTime} />
                      <button
                        type="button"
                        onClick={addTime}
                        disabled={!time || scheduleTimes.includes(time)}
                        className="border-line-soft text-ink-muted hover:border-brand/60 hover:text-ink rounded-lg border px-3 py-1.5 text-xs transition-colors disabled:opacity-50"
                      >
                        {scheduleTimes.includes(time) ? "Agregada ✓" : "Agregar hora"}
                      </button>
                    </div>
                    <BrandTimeZone id="cp-brand-zone" />
                    {scheduleTimes.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {scheduleTimes.map((t) => (
                          <span
                            key={t}
                            className="border-brand/40 bg-brand/10 text-ink inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
                          >
                            {formatTime12h(t)}
                            <button
                              type="button"
                              onClick={() => removeTime(t)}
                              className="text-ink-faint hover:text-state-danger"
                              aria-label={`Quitar ${t}`}
                            >
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-ink-faint text-[11px]">
                        Agrega una o varias horas (
                        {scheduleType === "daily" ? "se enviará cada día" : "en los días elegidos"}
                        ).
                      </p>
                    )}
                  </div>
                  )}
                  <div className="space-y-1.5" data-testid="campaign-date-range">
                    <Label className="text-ink-muted text-xs">
                      Publicar solo entre estas fechas (opcional)
                    </Label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="cp-start-date" className="text-ink-faint text-[11px]">
                          Desde
                        </Label>
                        <Input
                          id="cp-start-date"
                          type="date"
                          value={startDate}
                          max={endDate || undefined}
                          onChange={(e) => setStartDate(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="cp-end-date" className="text-ink-faint text-[11px]">
                          Hasta
                        </Label>
                        <Input
                          id="cp-end-date"
                          type="date"
                          value={endDate}
                          min={startDate || undefined}
                          onChange={(e) => setEndDate(e.target.value)}
                        />
                      </div>
                    </div>
                    <p className="text-ink-faint text-[11px]">
                      {startDate || endDate
                        ? `Publicará ${dateRangeLabel(startDate, endDate)}${endDate ? " y luego se marcará como completada" : ""}.`
                        : "Sin fechas, publica todos los días hasta que la pauses."}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Sección: Destinos */}
          <section className="border-line-soft space-y-4 border-t pt-5">
            <SectionHeader>Destinos</SectionHeader>
            <CampaignSenders wa={waLines} tg={tgLines} onChange={onSendersChange} />
            {offLine.length > 0 ? (
              <p className="text-state-warning text-[11px]">
                {offLine.length === 1
                  ? "1 grupo elegido es"
                  : `${offLine.length} grupos elegidos son`}{" "}
                de un número que no marcaste: no recibirán esta campaña.
              </p>
            ) : null}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>Grupos (WhatsApp / Telegram)</Label>
                <span className="text-ink-faint text-[11px]">
                  {targetGroups.length} seleccionado(s)
                </span>
              </div>
              {groupItems.length === 0 ? (
                <p className="border-line-soft bg-panel-raised text-ink-faint rounded-lg border px-3 py-2 text-xs">
                  No hay grupos. Conecta WhatsApp y sincroniza para difundir a tus grupos.
                </p>
              ) : (
                <div className="border-line-soft bg-panel-raised space-y-2 rounded-lg border p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={groupQuery}
                      onChange={(e) => setGroupQuery(e.target.value)}
                      placeholder="Buscar grupo…"
                      className="h-8 min-w-[8rem] flex-1"
                    />
                    {groupCats.length > 0 ? (
                      <select
                        aria-label="Filtrar por categoría"
                        value={groupCategory}
                        onChange={(e) => setGroupCategory(e.target.value)}
                        className="border-line-soft bg-panel-high text-ink h-8 rounded-lg border px-2 text-xs"
                      >
                        <option value="">Todas las categorías</option>
                        {groupCats.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setAllVisible(true)}
                      className="border-line-soft text-ink-muted hover:border-brand/60 hover:text-ink rounded-md border px-2 py-0.5 transition-colors"
                    >
                      Seleccionar aptos (
                      {
                        visibleGroups.filter(
                          (g) =>
                            groupStatus(g).status === "apto" &&
                            groupLineAllowed(g, waLines, tgLines),
                        ).length
                      }
                      )
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllVisible(false)}
                      className="border-line-soft text-ink-muted hover:border-brand/60 hover:text-ink rounded-md border px-2 py-0.5 transition-colors"
                    >
                      Ninguno
                    </button>
                    {otherCampaigns.length > 0 ? (
                      <select
                        aria-label="Usar grupos de otra campaña"
                        value=""
                        onChange={(e) => takeGroupsFrom(e.target.value)}
                        className="border-line-soft bg-panel-high text-ink-muted ml-auto h-7 max-w-[14rem] rounded-md border px-2 text-[11px]"
                      >
                        <option value="">Usar grupos de otra campaña…</option>
                        {otherCampaigns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.targetGroups?.length ?? 0})
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>
                  <div className="border-line-soft bg-panel max-h-64 space-y-0.5 overflow-y-auto rounded-md border p-1">
                    {visibleGroups.length === 0 ? (
                      <p className="text-ink-faint px-2 py-3 text-center text-xs">
                        Sin resultados.
                      </p>
                    ) : (
                      visibleGroups.map((g) => {
                        const st = groupStatus(g);
                        const chosen = targetGroups.includes(g.id);
                        // A kept-out or rule-blocked group can still be unticked, never ticked.
                        const lineOk = groupLineAllowed(g, waLines, tgLines);
                        const badge = lineBadge(g);
                        const locked = (st.status !== "apto" || !lineOk) && !chosen;
                        const issue = !lineOk
                          ? `Es de «${badge ?? "otro número"}», que no elegiste en «Enviar desde».`
                          : chosen
                            ? groupProblems(g)[0]
                            : st.reasons[0];
                        return (
                          <label
                            key={g.id}
                            title={issue}
                            className={cn(
                              "hover:bg-panel-high flex items-center gap-2 rounded-md px-2 py-1.5 text-sm",
                              locked ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={chosen}
                              disabled={locked}
                              onChange={() => toggleGroup(g.id)}
                              className="border-line-strong accent-brand size-4 rounded"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="text-ink block truncate">{g.name}</span>
                              {issue ? (
                                <span
                                  className={cn(
                                    "block truncate text-[10px]",
                                    chosen ? "text-state-warning" : "text-ink-faint",
                                  )}
                                >
                                  {issue}
                                </span>
                              ) : null}
                            </span>
                            <span
                              className={
                                g.channel === "tg"
                                  ? "shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-400"
                                  : "shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400"
                              }
                            >
                              {g.channel === "tg"
                                ? g.kind === "channel"
                                  ? "Canal TG"
                                  : "TG"
                                : "WA"}
                            </span>
                            {badge ? (
                              <span
                                data-testid="group-line-badge"
                                className="border-line-soft text-ink-muted shrink-0 rounded border px-1.5 py-0.5 text-[10px]"
                                title={`Sale desde ${badge}`}
                              >
                                {badge}
                              </span>
                            ) : null}
                            {(g.tags ?? []).slice(0, 2).map((t) => (
                              <span
                                key={t}
                                className="bg-panel-high text-ink-faint shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                              >
                                {t}
                              </span>
                            ))}
                            <span className="text-ink-faint shrink-0 text-[11px]">{g.members}</span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {blocked.length > 0 ? (
              <p
                className="border-state-warning/40 bg-state-warning/10 text-ink rounded-lg border px-3 py-2 text-xs"
                data-testid="blocked-groups"
              >
                {blocked.length === 1
                  ? "1 grupo elegido se omitirá"
                  : `${blocked.length} grupos elegidos se omitirán`}{" "}
                si no lo corriges:{" "}
                {blocked
                  .slice(0, 3)
                  .map((g) => `«${g.name}» (${groupProblems(g)[0]?.replace(/\.$/, "")})`)
                  .join("; ")}
                {blocked.length > 3 ? "…" : "."}
              </p>
            ) : null}

            {selectedGroups.length > 0 ? (
              <div className="space-y-1.5">
                <Label>Precio por moneda</Label>
                <p className="text-ink-faint text-[11px]">
                  Escribe el precio en cada moneda. En el mensaje usa{" "}
                  <code className="text-ink-muted">{"{{precio}}"}</code>: cada grupo verá el de su
                  país (Venezuela en Bs, Colombia en pesos, España en euros). No convertimos
                  monedas.
                </p>
                {neededCurrencies.length > 0 ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {neededCurrencies.map((cur) => (
                      <div key={cur} className="flex items-center gap-2">
                        <Label
                          htmlFor={`cp-price-${cur}`}
                          className="text-ink-muted w-36 shrink-0 text-xs"
                        >
                          {CURRENCY_LABEL[cur] ?? cur}
                        </Label>
                        <Input
                          id={`cp-price-${cur}`}
                          inputMode="decimal"
                          value={prices[cur] ?? ""}
                          onChange={(e) => setPrices((p) => ({ ...p, [cur]: e.target.value }))}
                          placeholder="Ej: 350"
                          className="h-8"
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
                {noCountry > 0 ? (
                  <p className="text-state-warning text-[11px]">
                    {noCountry === 1
                      ? "1 grupo no tiene país"
                      : `${noCountry} grupos no tienen país`}
                    : indícalo en Grupos → Configurar para saber en qué moneda va el precio.
                  </p>
                ) : null}
              </div>
            ) : null}

            {selectedGroups.length > 0 ? (
              <IgnoreRulesField checked={ignoreGroupRules} onChange={setIgnoreGroupRules} />
            ) : null}

            {hasWaGroup ? (
              <MentionAllField
                checked={mentionAll || messageMentionsAll(message)}
                fromText={!mentionAll && messageMentionsAll(message)}
                onChange={setMentionAll}
                groups={selectedGroups}
              />
            ) : null}

            {selectedGroups.length > 0 ? (
              <div className="space-y-1.5">
                <Label>Pie del mensaje</Label>
                <label className="border-line-soft bg-panel-raised flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={addFooter}
                    onChange={(e) => setAddFooter(e.target.checked)}
                    className="border-line-strong accent-brand mt-0.5 size-4 rounded"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="text-ink block text-sm">
                      Agregar redes, web y firma de NV Marketing
                    </span>
                    <span className="text-ink-faint block whitespace-pre-line text-[11px]">
                      {footer}
                    </span>
                    {(brandLinks.data?.socialLinks.length ?? 0) === 0 &&
                    !brandLinks.data?.website ? (
                      <span className="text-ink-faint block text-[11px]">
                        Agrega tus redes y tu web en Configuración → Redes y web.
                      </span>
                    ) : null}
                  </span>
                </label>
              </div>
            ) : null}

            {selectedGroups.length > 1 ? (
              <div className="space-y-1.5" data-testid="campaign-batches">
                <Label>Enviar por lotes</Label>
                <div className="border-line-soft bg-panel-raised flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 text-sm">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={batchSize !== ""}
                      onChange={(e) => setBatchSize(e.target.checked ? "20" : "")}
                      className="border-line-strong accent-brand size-4 rounded"
                    />
                    <span className="text-ink">De a</span>
                  </label>
                  <Input
                    aria-label="Grupos por lote"
                    type="number"
                    min={1}
                    max={500}
                    className="h-8 w-20"
                    value={batchSize}
                    disabled={batchSize === ""}
                    onChange={(e) => setBatchSize(e.target.value)}
                  />
                  <span className="text-ink">grupos, luego pausa de</span>
                  <Input
                    aria-label="Minutos de pausa"
                    type="number"
                    min={1}
                    max={240}
                    className="h-8 w-20"
                    value={batchPauseMin}
                    disabled={batchSize === ""}
                    onChange={(e) => setBatchPauseMin(e.target.value)}
                  />
                  <span className="text-ink">min</span>
                </div>
                <p className="text-ink-faint text-[11px]">
                  Reparte un envío grande para que tu número no parezca un robot. Sin marcar, se usan pausas
                  cortas automáticas.
                </p>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label>Estado de WhatsApp</Label>
              <label className="border-line-soft bg-panel-raised flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={postToWaStatus}
                  onChange={(e) => setPostToWaStatus(e.target.checked)}
                  className="border-line-strong mt-0.5 size-4 rounded accent-emerald-500"
                />
                <span className="min-w-0 flex-1">
                  <span className="text-ink block text-sm">
                    Publicar también en mi Estado de WhatsApp
                  </span>
                  <span className="text-ink-faint block text-[11px]">
                    Usa el mensaje y la primera imagen/video como Estado (Baileys). Se programa en
                    el calendario junto con la campaña.
                  </span>
                </span>
              </label>
            </div>

            <div className="space-y-1.5">
              <Label>Redes sociales</Label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setFb((v) => !v)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs transition-colors",
                    fb
                      ? "border-brand/60 bg-brand/10 text-ink"
                      : "border-line-soft text-ink-muted hover:border-line-bright",
                  )}
                >
                  Facebook
                </button>
                <button
                  type="button"
                  onClick={() => setIg((v) => !v)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs transition-colors",
                    ig
                      ? "border-brand/60 bg-brand/10 text-ink"
                      : "border-line-soft text-ink-muted hover:border-line-bright",
                  )}
                >
                  Instagram
                </button>
              </div>
              {ig ? (
                <div className="space-y-1.5 pt-1">
                  <Label htmlFor="cp-igformat">Formato de Instagram</Label>
                  <select
                    id="cp-igformat"
                    value={socialFormat}
                    onChange={(e) => setSocialFormat(e.target.value)}
                    className={selectClass}
                  >
                    {IG_FORMATS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          </section>
        </div>

        {/* ── Columna derecha: vista previa (sticky) ─────────────────── */}
        <div className="min-w-0">
          <div className="space-y-1.5 lg:sticky lg:top-0">
            <Label>Vista previa</Label>
            {countryOptions.length > 1 || (countryOptions.length === 1 && usesPriceVar(message)) ? (
              <div className="space-y-1" data-testid="preview-countries">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-ink-faint text-[11px]">Ver como un grupo de:</span>
                  {countryOptions.map((o) => {
                    const on =
                      (previewCountry ?? countryOf(previewGroup ?? selectedGroups[0]!)) === o.code;
                    return (
                      <button
                        key={o.code || "none"}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setPreviewCountry(o.code)}
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                          on
                            ? "border-brand/60 bg-brand/10 text-ink"
                            : "border-line-soft text-ink-muted hover:text-ink",
                        )}
                      >
                        {o.name}
                        {o.currency ? ` · ${o.currency}` : ""} ({o.count})
                      </button>
                    );
                  })}
                </div>
                {previewGroup && usesPriceVar(message) ? (
                  previewPrice ? (
                    <p className="text-ink-muted text-[11px]" data-testid="preview-price">
                      {"{{precio}}"} en este grupo: <b className="text-ink">{previewPrice}</b>
                    </p>
                  ) : (
                    <p className="text-state-warning text-[11px]" data-testid="preview-price">
                      {countryOf(previewGroup)
                        ? `Falta el precio en ${GROUP_COUNTRIES[countryOf(previewGroup)]!.currency}: estos grupos verían {{precio}} vacío.`
                        : "Estos grupos no tienen país: no sabemos en qué moneda mostrar {{precio}}."}
                    </p>
                  )
                ) : null}
              </div>
            ) : null}
            <ContentPreview
              message={previewMessage}
              attachments={attachments}
              groupName={previewGroup?.name}
              hasWaGroup={hasWaGroup}
              hasTgGroup={hasTgGroup}
              waStatus={postToWaStatus}
              fb={fb}
              ig={ig}
              igFormat={socialFormat}
            />
            {items.length > 0 ? (
              <div className="space-y-1.5" data-testid="items-preview">
                <p className="text-ink-muted text-[11px]">
                  Luego, {items.length === 1 ? "1 mensaje más" : `${items.length} mensajes más`}{" "}
                  (uno por producto):
                </p>
                {items.map((it, i) => {
                  const img = it.attachments?.[0];
                  const price = previewGroup
                    ? priceForGroup(
                        previewGroup,
                        it.prices && Object.keys(it.prices).length ? it.prices : prices,
                      )
                    : "";
                  const text = price ? it.text.replace(/\{\{\s*precio\s*\}\}/g, price) : it.text;
                  return (
                    <div
                      key={i}
                      className="border-line-soft bg-panel-raised flex gap-2 rounded-lg border p-1.5"
                    >
                      {img && (img.kind === "image" || img.mime?.startsWith("image/")) ? (
                        <img
                          src={img.url}
                          alt=""
                          className="size-12 shrink-0 rounded object-cover"
                        />
                      ) : null}
                      <p className="text-ink line-clamp-3 min-w-0 whitespace-pre-line text-[11px]">
                        {text || it.name}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : null}
            <p className="text-ink-faint text-[11px]">
              Así se verá tu contenido en cada canal antes de programar o publicar.
            </p>
          </div>
        </div>
      </div>
    </FormDialog>
  );
}

/**
 * «@todos» for this campaign: which of the chosen WhatsApp groups get the
 * visible mention of every member, how many people that notifies, and the risk.
 */
function MentionAllField({
  checked,
  fromText,
  onChange,
  groups,
}: {
  checked: boolean;
  fromText: boolean;
  onChange: (v: boolean) => void;
  groups: { name: string; channel: string; kind?: string; members: number; mentionAll?: boolean }[];
}) {
  const wa = groups.filter((g) => g.channel === "wa");
  const ok = wa.filter((g) => g.mentionAll && !mentionAllBlocker(g));
  const people = ok.reduce((n, g) => n + (g.members || 0), 0);
  return (
    <div className="space-y-1.5" data-testid="mention-all-field">
      <Label>Mencionar a todos (@todos)</Label>
      <label className="border-line-soft bg-panel-raised flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5">
        <input
          type="checkbox"
          checked={checked}
          disabled={fromText}
          onChange={(e) => onChange(e.target.checked)}
          className="border-line-strong accent-brand mt-0.5 size-4 rounded"
        />
        <span className="min-w-0 flex-1">
          <span className="text-ink block text-sm">
            Etiquetar a cada miembro en los grupos que lo tienen activado
          </span>
          <span className="text-ink-faint block text-[11px]">
            La lista de @ se ve en el mensaje (no hay mención oculta). Solo en grupos donde activaste
            «@todos», de hasta 256 miembros y una vez al día por grupo. Escribe @todos en el texto
            para elegir dónde va la lista.
          </span>
          {fromText ? (
            <span className="text-ink-faint block text-[11px]">Activado porque el mensaje tiene «@todos».</span>
          ) : null}
          {checked ? (
            <span
              className={cn("mt-1 block text-[11px]", ok.length ? "text-state-warning" : "text-ink-muted")}
              data-testid="mention-all-summary"
            >
              {ok.length
                ? `Avisará a unas ${people} personas en ${ok.length} de ${wa.length} ${wa.length === 1 ? "grupo" : "grupos"}. Etiquetar a todos con publicidad puede hacer que te reporten o te saquen del grupo; úsalo solo donde el grupo lo acepta.`
                : "Ninguno de los grupos elegidos tiene @todos activado: actívalo en Grupos → Configurar."}
            </span>
          ) : null}
        </span>
      </label>
    </div>
  );
}

/**
 * «Leer las reglas de los grupos» on/off. On (default): the panel skips groups
 * whose rules forbid ads or ask for price/photo, and respects hours and the
 * daily limit. Off: the campaign goes to every chosen group.
 */
function IgnoreRulesField({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="space-y-1.5" data-testid="ignore-rules-field">
      <Label>Reglas de los grupos</Label>
      <label className="border-line-soft bg-panel-raised flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5">
        <input
          type="checkbox"
          checked={!checked}
          onChange={(e) => onChange(!e.target.checked)}
          className="border-line-strong accent-brand mt-0.5 size-4 rounded"
          aria-label="Leer las reglas de los grupos"
        />
        <span className="min-w-0 flex-1">
          <span className="text-ink block text-sm">Leer las reglas de los grupos</span>
          <span className="text-ink-faint block text-[11px]" data-testid="ignore-rules-hint">
            {checked
              ? "Desactivado: se publica en todos los grupos elegidos aunque sus reglas prohíban publicidad o pidan precio o foto, a cualquier hora y sin límite por día. Solo se saltan los grupos que apartaste, los que marcaste como familia, trabajo, estudios, noticias o enlaces, y los cerrados por sus administradores. Ojo: los admins pueden sacar tu número si rompes sus reglas."
              : "Activado: se saltan los grupos cuyas reglas prohíben publicidad o piden precio o foto, y se respetan los horarios y el límite por día."}
          </span>
        </span>
      </label>
    </div>
  );
}
