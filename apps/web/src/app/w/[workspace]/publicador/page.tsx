import * as React from "react";
import { useParams } from "react-router-dom";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  ImageOff,
  KeyRound,
  Radio,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  PUBLISHER_NETWORK_LABEL,
  PUBLISHER_STATUS_LABEL,
  splitPublisherItems,
  type PublisherItem,
  type PublisherStatus,
} from "@nv/domain";

import { usePublisherDecide, usePublisherItems, usePublisherKey, usePublisherSetup } from "@/hooks/use-publisher";
import { useConfirm } from "@/providers/confirm-provider";
import { useAuthStore } from "@/stores/auth-store";
import { API_URL } from "@/lib/env";
import { n8nPanelSnippet, networksLabel, publisherEndpoint, timeLeftLabel } from "@/lib/publisher";
import { sinceLabel } from "@/components/admin/logins-section";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/common/panel";
import { EmptyState } from "@/components/common/empty-state";
import { ListSkeleton } from "@/components/common/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const STATUS_VARIANT: Record<PublisherStatus, "default" | "success" | "warning" | "danger" | "neutral"> = {
  propuesta: "default",
  aprobada: "default",
  descartada: "neutral",
  vencida: "neutral",
  publicada: "success",
  parcial: "warning",
  fallida: "danger",
};

function copy(text: string, ok: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(ok))
    .catch(() => toast.error("No se pudo copiar."));
}

function Cover({ item, className }: { item: PublisherItem; className?: string }) {
  const [broken, setBroken] = React.useState(false);
  return (
    <div className={cn("bg-panel-raised relative overflow-hidden", className)}>
      {item.imageUrl && !broken ? (
        <img
          src={item.imageUrl}
          alt={item.name}
          className="size-full object-cover"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
        />
      ) : (
        <div className="text-ink-faint grid size-full place-items-center">
          <ImageOff className="size-7" />
        </div>
      )}
    </div>
  );
}

function ProposalCard({ item, canDecide }: { item: PublisherItem; canDecide: boolean }) {
  const decide = usePublisherDecide();
  const confirm = useConfirm();
  const [open, setOpen] = React.useState(false);
  const busy = decide.isPending;
  const left = timeLeftLabel(item.expiresAt);
  return (
    <Panel className="overflow-hidden" data-testid="publisher-proposal">
      <div className="flex flex-col sm:flex-row">
        <Cover item={item} className="aspect-[2/1] w-full shrink-0 sm:aspect-square sm:w-56" />
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-ink-bright text-base font-semibold">{item.name}</h3>
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer noopener"
                className="text-brand inline-flex max-w-full items-center gap-1 truncate text-xs hover:underline"
              >
                <span className="truncate">{item.url}</span> <ExternalLink className="size-3 shrink-0" />
              </a>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {item.networks.map((n) => (
                <Badge key={n} variant="outline">
                  {PUBLISHER_NETWORK_LABEL[n]}
                </Badge>
              ))}
              {left ? <Badge variant="warning">{left}</Badge> : null}
            </div>
          </div>
          <p
            className={cn("text-ink whitespace-pre-wrap break-words text-sm", !open && "line-clamp-6")}
            data-testid="publisher-text"
          >
            {item.text}
          </p>
          {item.report ? (
            <details className="text-ink-muted group text-xs">
              <summary className="hover:text-ink inline-flex cursor-pointer list-none items-center gap-1">
                <ShieldCheck className="size-3.5" /> Cómo se revisó
                <ChevronDown className="size-3 transition-transform group-open:rotate-180" />
              </summary>
              <p className="mt-2 whitespace-pre-wrap">{item.report}</p>
            </details>
          ) : null}
          <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
            {canDecide ? (
              <>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => decide.mutate({ id: item.id, decision: "aprobar" })}
                  aria-label={`Aprobar y publicar ${item.name}`}
                >
                  <Check className="size-4" /> Aprobar y publicar
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  aria-label={`Descartar ${item.name}`}
                  onClick={async () => {
                    const ok = await confirm({
                      title: `¿Descartar «${item.name}»?`,
                      description: "No se publicará y n8n no la volverá a proponer.",
                      confirmLabel: "Descartar",
                      destructive: true,
                    });
                    if (ok) decide.mutate({ id: item.id, decision: "descartar" });
                  }}
                >
                  <X className="size-4" /> Descartar
                </Button>
              </>
            ) : (
              <p className="text-ink-faint text-xs">Solo Dueño, Admin o Editor pueden aprobar.</p>
            )}
            <button
              type="button"
              className="text-ink-faint hover:text-ink ml-auto text-xs"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? "Ver menos" : "Ver texto completo"}
            </button>
            <button
              type="button"
              className="text-ink-faint hover:text-ink inline-flex items-center gap-1 text-xs"
              onClick={() => copy(item.text, "Texto copiado.")}
            >
              <Copy className="size-3.5" /> Copiar
            </button>
          </div>
          <p className="text-ink-faint text-[11px]">
            Propuesta {sinceLabel(item.createdAt).toLowerCase()} para {networksLabel(item)}.
          </p>
        </div>
      </div>
    </Panel>
  );
}

function HistoryRow({ item }: { item: PublisherItem }) {
  const results = item.networks.map((n) => ({ n, r: item.results[n] }));
  return (
    <li className="flex gap-3 p-3" data-testid="publisher-history-item">
      <Cover item={item} className="size-14 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer noopener"
            className="text-ink-bright truncate text-sm font-semibold hover:underline"
          >
            {item.name}
          </a>
          <Badge variant={STATUS_VARIANT[item.status]} data-testid="publisher-status">
            {PUBLISHER_STATUS_LABEL[item.status]}
          </Badge>
        </div>
        {item.status === "aprobada" || item.status === "publicada" || item.status === "parcial" || item.status === "fallida" ? (
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {results.map(({ n, r }) =>
              !r ? (
                <span key={n} className="text-ink-faint">
                  {PUBLISHER_NETWORK_LABEL[n]}: publicando…
                </span>
              ) : r.ok ? (
                r.link ? (
                  <a
                    key={n}
                    href={r.link}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-state-success inline-flex items-center gap-1 hover:underline"
                  >
                    <CheckCircle2 className="size-3.5" /> Ver en {PUBLISHER_NETWORK_LABEL[n]}
                  </a>
                ) : (
                  <span key={n} className="text-state-success inline-flex items-center gap-1">
                    <CheckCircle2 className="size-3.5" />
                    {n === "tiktok" ? "En tu bandeja de TikTok" : `Publicada en ${PUBLISHER_NETWORK_LABEL[n]}`}
                  </span>
                )
              ) : (
                <span key={n} className="text-state-danger inline-flex items-center gap-1" title={r.error ?? ""}>
                  <XCircle className="size-3.5" /> {PUBLISHER_NETWORK_LABEL[n]}: {r.error}
                </span>
              ),
            )}
          </div>
        ) : null}
        <p className="text-ink-faint text-[11px]">
          {item.decidedBy && item.decidedAt
            ? `${item.status === "descartada" ? "Descartada" : "Aprobada"} por ${item.decidedBy} · ${sinceLabel(item.decidedAt).toLowerCase()}`
            : item.status === "vencida"
              ? "Nadie respondió a tiempo; n8n puede volver a proponerla otro día."
              : sinceLabel(item.updatedAt)}
        </p>
      </div>
    </li>
  );
}

function SetupDialog({
  open,
  onOpenChange,
  canManage,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  canManage: boolean;
}) {
  const setup = usePublisherSetup();
  const { create, remove } = usePublisherKey();
  const confirm = useConfirm();
  const [fresh, setFresh] = React.useState<string | null>(null);
  const endpoint = publisherEndpoint(API_URL);
  const s = setup.data;
  React.useEffect(() => {
    if (!open) setFresh(null);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Conectar tu n8n</DialogTitle>
          <DialogDescription>
            Tu flujo de herramientas gratis manda aquí lo que encuentra; tú lo apruebas y n8n lo publica.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div className="space-y-1">
            <p className="text-ink-faint text-xs font-semibold uppercase tracking-wide">1. Dirección</p>
            <div className="bg-panel-raised flex items-center gap-2 rounded-lg px-3 py-2">
              <code className="text-ink min-w-0 flex-1 truncate text-xs" data-testid="publisher-endpoint">
                {endpoint || "Sin servidor configurado"}
              </code>
              {endpoint ? (
                <button
                  type="button"
                  className="text-ink-faint hover:text-ink"
                  aria-label="Copiar dirección"
                  onClick={() => copy(endpoint, "Dirección copiada.")}
                >
                  <Copy className="size-4" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-ink-faint text-xs font-semibold uppercase tracking-wide">2. Llave</p>
            {fresh ? (
              <div className="border-state-warning/40 bg-state-warning/10 space-y-2 rounded-lg border p-3">
                <p className="text-ink text-xs">
                  Cópiala ahora: por seguridad <b>no se vuelve a mostrar</b>.
                </p>
                <div className="flex items-center gap-2">
                  <code className="text-ink-bright min-w-0 flex-1 break-all text-xs" data-testid="publisher-new-key">
                    {fresh}
                  </code>
                  <Button size="sm" variant="secondary" onClick={() => copy(fresh, "Llave copiada.")}>
                    <Copy className="size-3.5" /> Copiar
                  </Button>
                </div>
              </div>
            ) : s?.hasKey ? (
              <p className="text-ink-muted text-xs" data-testid="publisher-key-status">
                Llave activa ····{s.keyHint}. Creada {sinceLabel(s.keyCreatedAt).toLowerCase()} ·{" "}
                {s.lastUsedAt ? `n8n la usó ${sinceLabel(s.lastUsedAt).toLowerCase()}` : "n8n aún no la ha usado"}.
              </p>
            ) : (
              <p className="text-ink-muted text-xs">Aún no hay llave: crea una para que n8n pueda entrar.</p>
            )}
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={create.isPending}
                  onClick={async () => {
                    if (s?.hasKey) {
                      const ok = await confirm({
                        title: "¿Crear una llave nueva?",
                        description: "La llave actual deja de funcionar: tendrás que pegar la nueva en n8n.",
                        confirmLabel: "Crear nueva",
                      });
                      if (!ok) return;
                    }
                    const r = await create.mutateAsync();
                    setFresh(r.key);
                  }}
                >
                  <KeyRound className="size-4" /> {s?.hasKey ? "Crear una nueva" : "Crear llave"}
                </Button>
                {s?.hasKey ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    onClick={async () => {
                      const ok = await confirm({
                        title: "¿Borrar la llave?",
                        description: "n8n ya no podrá enviar propuestas ni resultados hasta que crees otra.",
                        confirmLabel: "Borrar",
                        destructive: true,
                      });
                      if (ok) {
                        await remove.mutateAsync();
                        setFresh(null);
                      }
                    }}
                  >
                    Borrar llave
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="text-ink-faint text-xs">Solo el Dueño o un Admin pueden crear la llave.</p>
            )}
          </div>

          <div className="space-y-1">
            <p className="text-ink-faint text-xs font-semibold uppercase tracking-wide">3. En n8n</p>
            <p className="text-ink-muted text-xs">
              Abre el nodo <b>Configuración</b> de cada flujo (Facebook/Instagram y TikTok) y pon:
            </p>
            <pre className="bg-panel-raised text-ink overflow-x-auto rounded-lg p-3 text-xs" data-testid="publisher-snippet">
              {n8nPanelSnippet(endpoint, fresh)}
            </pre>
            <p className="text-ink-faint text-[11px]">
              Si prefieres seguir aprobando en Telegram, deja <code>aprobarEn: &apos;telegram&apos;</code>: igual verás aquí
              el historial de lo publicado.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** «NV Publicador»: approve what the n8n free-tools flows propose, and see what got published. */
export default function PublicadorPage() {
  const { workspace: slug } = useParams<{ workspace: string }>();
  const role = useAuthStore((s) => s.memberships.find((m) => m.workspaceSlug === slug)?.role);
  const canManage = role === "Owner" || role === "Admin";
  const canDecide = canManage || role === "Editor";
  const items = usePublisherItems();
  const setup = usePublisherSetup();
  const [setupOpen, setSetupOpen] = React.useState(false);
  const { pending, history } = React.useMemo(() => splitPublisherItems(items.data ?? []), [items.data]);
  const [tab, setTab] = React.useState<string>("pendientes");
  const connected = !!setup.data?.hasKey;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Automatización"
        title="NV Publicador"
        description="Lo que tu n8n encontró para publicar en Facebook, Instagram y TikTok. Apruébalo o descártalo aquí."
        actions={
          <Button variant={connected ? "secondary" : "default"} onClick={() => setSetupOpen(true)}>
            <Radio className="size-4" /> {connected ? "Conexión con n8n" : "Conectar n8n"}
          </Button>
        }
      />

      {setup.data && !connected ? (
        <Panel className="border-brand/30 flex flex-wrap items-center gap-3 p-4" data-testid="publisher-connect-hint">
          <Radio className="text-brand size-5" />
          <p className="text-ink min-w-0 flex-1 text-sm">
            Conecta tu n8n con una llave para que las propuestas lleguen aquí en vez de (o además de) Telegram.
          </p>
          <Button size="sm" onClick={() => setSetupOpen(true)}>
            Conectar
          </Button>
        </Panel>
      ) : null}

      {items.isLoading ? (
        <ListSkeleton rows={3} />
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="pendientes">Por revisar ({pending.length})</TabsTrigger>
            <TabsTrigger value="historial">Historial ({history.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="pendientes" className="space-y-3 pt-3">
            {pending.length ? (
              pending.map((item) => <ProposalCard key={item.id} item={item} canDecide={canDecide} />)
            ) : (
              <EmptyState
                icon={CheckCircle2}
                title="Nada por revisar"
                description={
                  connected
                    ? "Cuando tu n8n encuentre una herramienta gratis que pase las pruebas, aparecerá aquí."
                    : "Conecta tu n8n y aquí verás cada herramienta que encuentre antes de publicarla."
                }
              />
            )}
          </TabsContent>
          <TabsContent value="historial" className="pt-3">
            {history.length ? (
              <Panel>
                <ul className="divide-line-soft divide-y">
                  {history.map((item) => (
                    <HistoryRow key={item.id} item={item} />
                  ))}
                </ul>
              </Panel>
            ) : (
              <EmptyState
                title="Aún no hay historial"
                description="Aquí quedará lo que apruebes o descartes y el enlace de cada publicación."
              />
            )}
          </TabsContent>
        </Tabs>
      )}

      <SetupDialog open={setupOpen} onOpenChange={setSetupOpen} canManage={canManage} />
    </div>
  );
}
