import { BadRequestException } from "@nestjs/common";
import {
  campaignDays,
  isWindowStart,
  timesOutsideWindow,
  windowClashes,
  windowLabel,
  type WindowCampaign,
} from "@nv/domain";

/**
 * «Horario recomendado»: a campaign's 3-hour slot must be a valid start, only
 * applies to daily/weekly campaigns, its send times must fall inside it and it
 * may not overlap the slot of another campaign of the same brand.
 * Returns the value to store (null clears it).
 */
export function checkSendWindow(campaign: WindowCampaign, others: WindowCampaign[]): string | null {
  const start = campaign.sendWindow ?? null;
  if (!start) return null;
  if (!isWindowStart(start)) {
    throw new BadRequestException(
      "La franja recomendada debe empezar a una hora «HH:MM» que deje 3 horas antes de medianoche (a más tardar 21:00).",
    );
  }
  if (campaign.scheduleType !== "daily" && campaign.scheduleType !== "weekly") {
    throw new BadRequestException("La franja de 3 horas solo sirve para campañas diarias o semanales.");
  }
  const times = campaign.scheduleTimes?.length ? campaign.scheduleTimes : campaign.scheduleAt ? [campaign.scheduleAt] : [];
  const outside = timesOutsideWindow(times, start);
  if (outside.length) {
    throw new BadRequestException(
      `Las horas ${outside.join(", ")} quedan fuera de la franja ${windowLabel(start)}. Pon todas las horas dentro de la franja.`,
    );
  }
  const clash = windowClashes(start, campaignDays(campaign), others, {
    excludeId: campaign.id,
    onlyWindows: true,
  })[0];
  if (clash) {
    throw new BadRequestException(
      `La franja ${windowLabel(start)} choca con la campaña «${clash.name}» (${clash.label}). Elige otra o pulsa «Recomendar».`,
    );
  }
  return start;
}
