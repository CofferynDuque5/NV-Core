import * as React from "react";
import { Clock3, Sparkles, X } from "lucide-react";
import {
  CAMPAIGN_WINDOW_HOURS,
  hhmmMinutes,
  isWindowStart,
  minutesToHHMM,
  recommendWindow,
  windowClashes,
  windowFitsHours,
  windowTimes,
  type WindowCampaign,
} from "@nv/domain";

import { formatTime12h } from "@/lib/schedule";

/** Every start a slot can have, one per hour (the last one ends at midnight). */
const ALL_STARTS = Array.from({ length: 22 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

function label12(start: string): string {
  const s = hhmmMinutes(start) ?? 0;
  return `${formatTime12h(start)} – ${formatTime12h(minutesToHHMM(s + CAMPAIGN_WINDOW_HOURS * 60))}`;
}

/**
 * «Horario recomendado»: the campaign gets its own 3-hour slot of the day,
 * chosen so it never overlaps the slot of another campaign of the brand. Its
 * send times (1 to 3) are spread inside the slot.
 */
export function SendWindowField({
  value,
  times,
  days,
  others,
  excludeId,
  hours,
  onChange,
}: {
  value: string | null;
  times: string[];
  days: number[];
  others: WindowCampaign[];
  excludeId?: string | null;
  hours: { from: string; until: string } | null;
  onChange: (window: string | null, times: string[]) => void;
}) {
  const [full, setFull] = React.useState(false);
  const count = Math.min(3, Math.max(1, times.length || 1));
  const otherWindows = others.filter((o) => o.id !== excludeId && isWindowStart(o.sendWindow) && o.status !== "completada");

  function recommend() {
    const rec = recommendWindow(others, { days, excludeId, hours });
    if (!rec) {
      setFull(true);
      return;
    }
    setFull(false);
    onChange(rec.start, windowTimes(rec.start, 1));
  }

  if (!value) {
    return (
      <div className="border-brand/30 bg-brand/5 space-y-2 rounded-xl border p-3" data-testid="send-window">
        <div className="flex items-start gap-2.5">
          <Clock3 className="text-brand mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-ink text-sm font-medium">Horario recomendado · {CAMPAIGN_WINDOW_HOURS} horas al día</div>
            <p className="text-ink-muted text-xs">
              Te damos una franja de {CAMPAIGN_WINDOW_HOURS} horas para publicar que no choca con tus otras campañas.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={recommend}
          className="bg-brand inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
        >
          <Sparkles className="size-3.5" aria-hidden />
          Recomendar franja
        </button>
        {full ? (
          <p className="text-state-warning text-[11px]" role="alert">
            Todas las franjas del día ya tienen otra campaña{hours ? " dentro de tu horario de envío" : ""}. Usa horas
            sueltas o termina alguna campaña.
          </p>
        ) : null}
      </div>
    );
  }

  const ownClashes = windowClashes(value, days, others, { excludeId });

  return (
    <div className="border-brand/40 bg-brand/5 space-y-3 rounded-xl border p-3" data-testid="send-window">
      <div className="flex items-start gap-2.5">
        <Clock3 className="text-brand mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-ink text-sm font-medium">
            Publica entre <span data-testid="send-window-label">{label12(value)}</span>
          </div>
          <p className="text-ink-muted text-xs">
            {days.length === 7 ? "Todos los días" : "Los días elegidos"}, a las{" "}
            {times.map((t) => formatTime12h(t)).join(", ")}.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange(null, times)}
          className="text-ink-faint hover:text-state-danger shrink-0 p-1"
          aria-label="Quitar franja recomendada"
          title="Quitar franja"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-ink-faint text-[11px]">Franja</span>
          <select
            aria-label="Franja de 3 horas"
            value={value}
            onChange={(e) => onChange(e.target.value, windowTimes(e.target.value, count))}
            className="border-line-soft bg-panel text-ink h-9 w-full rounded-lg border px-2 text-sm"
          >
            {ALL_STARTS.map((s) => {
              const clash = windowClashes(s, days, others, { excludeId, onlyWindows: true })[0];
              const outside = !windowFitsHours(s, hours);
              return (
                <option key={s} value={s} disabled={Boolean(clash) && s !== value}>
                  {label12(s)}
                  {clash ? ` · ocupada por «${clash.name}»` : outside ? " · fuera de tu horario" : ""}
                </option>
              );
            })}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-ink-faint text-[11px]">Envíos dentro de la franja</span>
          <select
            aria-label="Envíos dentro de la franja"
            value={count}
            onChange={(e) => onChange(value, windowTimes(value, Number(e.target.value)))}
            className="border-line-soft bg-panel text-ink h-9 w-full rounded-lg border px-2 text-sm"
          >
            <option value={1}>1 envío (al empezar)</option>
            <option value={2}>2 envíos (cada hora y media)</option>
            <option value={3}>3 envíos (uno por hora)</option>
          </select>
        </label>
      </div>

      {ownClashes.length > 0 ? (
        <p className="text-state-warning text-[11px]">
          Comparte horario con {ownClashes.map((c) => `«${c.name}» (${c.label})`).join(", ")}.
          {ownClashes.some((c) => c.isWindow) ? " Elige otra franja para poder guardar." : ""}
        </p>
      ) : (
        <p className="text-state-success text-[11px]">No choca con ninguna otra campaña de esta marca.</p>
      )}
      {otherWindows.length > 0 ? (
        <p className="text-ink-faint text-[11px]">
          Tus otras franjas:{" "}
          {otherWindows.map((o) => `«${o.name}» ${label12(o.sendWindow!)}`).join(" · ")}
        </p>
      ) : null}
    </div>
  );
}
