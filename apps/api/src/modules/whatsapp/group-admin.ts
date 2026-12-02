/** Our own account in a WhatsApp group's participant list (pure helpers). */

/** A participant as Baileys reports it (fields vary by version). */
interface Participant {
  id?: unknown;
  lid?: unknown;
  phoneNumber?: unknown;
  jid?: unknown;
  admin?: unknown;
}

/** «5511999:12@s.whatsapp.net» / «123@lid» → «5511999» / «123» (device and server dropped). */
function jidUser(jid: unknown): string | null {
  if (typeof jid !== "string" || !jid) return null;
  return jid.split("@")[0]!.split(":")[0]! || null;
}

/**
 * Whether our own account is an admin in a group's participant list. Our
 * account can show up by phone JID or by its «@lid» id, so both are compared.
 */
export function isAdminIn(participants: unknown, own: { id?: string | null; lid?: string | null } | null | undefined): boolean {
  if (!Array.isArray(participants) || !own) return false;
  const mine = new Set([jidUser(own.id), jidUser(own.lid)].filter((v): v is string => !!v));
  if (mine.size === 0) return false;
  return (participants as Participant[]).some((p) => {
    if (!p?.admin) return false;
    return [p.id, p.lid, p.phoneNumber, p.jid].some((j) => {
      const u = jidUser(j);
      return !!u && mine.has(u);
    });
  });
}

/** Whether a participant list (strings or objects) includes our own account. */
export function includesMe(participants: unknown, own: { id?: string | null; lid?: string | null } | null | undefined): boolean {
  if (!Array.isArray(participants) || !own) return false;
  const mine = new Set([jidUser(own.id), jidUser(own.lid)].filter((v): v is string => !!v));
  return (participants as (Participant | string)[]).some((p) =>
    (typeof p === "string" ? [p] : [p?.id, p?.lid, p?.phoneNumber, p?.jid]).some((j) => {
      const u = jidUser(j);
      return !!u && mine.has(u);
    }),
  );
}
