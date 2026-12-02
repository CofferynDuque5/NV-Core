/**
 * «@todos»: a campaign message that mentions every member of a WhatsApp group.
 *
 * Only the VISIBLE version exists: the message carries one «@number» per
 * member, so everyone sees who was tagged. A hidden mention (notifying all
 * without showing it) is the pattern WhatsApp users report as spam most, so
 * NV Marketing does not offer it.
 *
 * Even visible, tagging a whole group with publicity can get the number
 * reported or removed. So it is off by default and only goes out:
 * - in groups where the user switched it on (they confirm the group allows it);
 * - in groups of at most {@link MENTION_ALL_MAX_MEMBERS} members;
 * - at most once per group per day (the next sends that day go without it).
 */

/** Biggest group where «@todos» is allowed (WhatsApp's classic group size). */
export const MENTION_ALL_MAX_MEMBERS = 256;
/** Written in the message, «@todos» marks where the member list goes. */
export const MENTION_ALL_TOKEN = /@todos\b/i;

export interface MentionAllGroup {
  channel?: string | null;
  kind?: string | null;
  members?: number | null;
  mentionAll?: boolean;
  /** Last time a campaign mentioned everyone in it (ISO or Date). */
  mentionAllAt?: string | Date | null;
}

/** True when the campaign message asks for «@todos» in its text. */
export function messageMentionsAll(text: string | null | undefined): boolean {
  return MENTION_ALL_TOKEN.test(text ?? "");
}

/**
 * Why a group can never get «@todos» (null = it can be switched on): only
 * WhatsApp groups (not channels), up to {@link MENTION_ALL_MAX_MEMBERS} members.
 */
export function mentionAllBlocker(g: MentionAllGroup): string | null {
  if ((g.channel ?? "wa") !== "wa") return "@todos solo funciona en grupos de WhatsApp.";
  if (g.kind === "channel") return "@todos no se usa en canales.";
  if ((g.members ?? 0) > MENTION_ALL_MAX_MEMBERS)
    return `@todos solo se permite en grupos de hasta ${MENTION_ALL_MAX_MEMBERS} miembros (este tiene ${g.members}).`;
  return null;
}

/**
 * Whether this send to the group carries «@todos»: the campaign asks for it,
 * the user switched it on for the group, the group qualifies, and it was not
 * used there yet on `today` (brand's calendar day, «YYYY-MM-DD», via `dayOf`).
 */
export function mentionAllApplies(
  g: MentionAllGroup,
  campaignWants: boolean,
  today: string,
  dayOf: (d: Date) => string,
): { apply: boolean; reason: string | null } {
  if (!campaignWants) return { apply: false, reason: null };
  if (!g.mentionAll) return { apply: false, reason: "el grupo no tiene @todos activado" };
  const blocked = mentionAllBlocker(g);
  if (blocked) return { apply: false, reason: blocked };
  const last = g.mentionAllAt ? new Date(g.mentionAllAt) : null;
  if (last && !Number.isNaN(last.getTime()) && dayOf(last) === today)
    return { apply: false, reason: "ya se mencionó a todos hoy en este grupo (máximo 1 vez al día)" };
  return { apply: true, reason: null };
}

/** «@todos» removed from a message that goes without the member list. */
export function withoutMentionToken(text: string): string {
  return text
    .replace(new RegExp(`[ \\t]*${MENTION_ALL_TOKEN.source}[ \\t]*`, "gi"), " ")
    .replace(/ +\n/g, "\n")
    .replace(/\n +/g, "\n")
    .replace(/ +([,.;:!?])/g, "$1")
    .replace(/ {2,}/g, " ")
    .trim();
}

/**
 * The message with the visible member list: each member as «@number». It
 * replaces the first «@todos» in the text; without one, it goes at the end.
 */
export function withMentionList(text: string, users: string[]): string {
  const list = users.map((u) => `@${u}`).join(" ");
  if (!list) return withoutMentionToken(text);
  if (!MENTION_ALL_TOKEN.test(text)) return `${text.trimEnd()}\n\n${list}`;
  const MARK = "\u0000";
  const marked = withoutMentionToken(text.replace(MENTION_ALL_TOKEN, MARK));
  return marked.replace(MARK, list);
}
