/**
 * WhatsApp (Baileys) reconnection policy — pure, side-effect-free so it can be
 * reasoned about and unit-tested in isolation.
 *
 * A dropped WhatsApp Web socket is not one thing: some closes are transient
 * (retry with backoff), some mean the credentials are dead (clear them and ask
 * for a fresh QR), and some mean retrying is actively harmful (another session
 * took over, or the account is blocked — stop and alert a human). Reconnecting
 * blindly every 2s, as the naive loop did, hammers WhatsApp and can look like
 * abuse; classifying the close first is what makes the client well-behaved.
 */

/** What to do after a connection close. */
export type ReconnectAction = "clear" | "retry" | "stop";

export interface DisconnectDecision {
  action: ReconnectAction;
  /** Human-readable reason, surfaced to the panel / notifications. */
  reason: string;
  /** Whether this is a normal, expected close (don't alarm the user). */
  expected?: boolean;
  /** Wait at least this long before the retry (ms). */
  minDelayMs?: number;
  /** Don't raise an alert/notification for this close. */
  quiet?: boolean;
}

/** What else we know about a close, beyond its code. */
export interface CloseContext {
  /** Consecutive closes with this same code without opening in between (this one included). */
  streak?: number;
  /** This process still holds the cross-process owner lock of the session. */
  ownsLock?: boolean;
}

/**
 * A "bad session" (500) is very often a passing stream error on WhatsApp's
 * side, not dead credentials: deleting them on the first one forced a new QR
 * for nothing. Only after this many in a row are the credentials dropped.
 */
export const BAD_SESSION_CLEAR_AFTER = 3;
/** "Connection replaced" (440) retries before stopping, while we still own the session. */
export const REPLACED_RETRIES = 2;
/** Pause before retrying after a 440, so a twin socket has time to go away. */
export const REPLACED_DELAY_MS = 30_000;

/**
 * Baileys `DisconnectReason` codes (HTTP-like). Duplicated here as plain numbers
 * so the policy never has to load the ESM-only Baileys package to classify.
 */
export const DISCONNECT = {
  loggedOut: 401,
  forbidden: 403,
  connectionLost: 408, // also `timedOut`
  multideviceMismatch: 411,
  connectionClosed: 428,
  connectionReplaced: 440,
  badSession: 500,
  unavailableService: 503,
  restartRequired: 515,
} as const;

/** Stop retrying after this many consecutive failed reconnects → alert a human. */
export const MAX_RECONNECT_ATTEMPTS = 10;

/**
 * Classify a socket close into an action.
 * @param statusCode the Baileys `lastDisconnect.error.output.statusCode`, if any
 */
export function classifyDisconnect(statusCode: number | undefined, ctx: CloseContext = {}): DisconnectDecision {
  const streak = Math.max(1, ctx.streak ?? 1);
  const ownsLock = ctx.ownsLock ?? true;
  switch (statusCode) {
    case DISCONNECT.loggedOut:
      return { action: "clear", reason: "Sesión cerrada desde el teléfono. Vuelve a escanear el QR." };
    case DISCONNECT.badSession:
      if (streak < BAD_SESSION_CLEAR_AFTER) {
        return { action: "retry", reason: "WhatsApp devolvió un error de sesión; reintentando sin borrar la vinculación." };
      }
      return { action: "clear", reason: "La sesión guardada está dañada. Vuelve a escanear el QR." };
    case DISCONNECT.multideviceMismatch:
      return { action: "clear", reason: "Desajuste de multidispositivo. Vuelve a vincular escaneando el QR." };
    case DISCONNECT.connectionReplaced:
      if (!ownsLock) {
        // Another copy of the app on this same server runs the number now: let it.
        return {
          action: "stop",
          reason: "Otro proceso del servidor atiende este número.",
          expected: true,
          quiet: true,
        };
      }
      if (streak <= REPLACED_RETRIES) {
        return {
          action: "retry",
          reason: "WhatsApp cerró esta conexión porque se abrió otra igual; reintento en un momento.",
          minDelayMs: REPLACED_DELAY_MS,
        };
      }
      return {
        action: "stop",
        reason: "Otra sesión de WhatsApp Web tomó el control. Cierra las demás y reconecta manualmente.",
      };
    case DISCONNECT.forbidden:
      return {
        action: "stop",
        reason: "WhatsApp rechazó la conexión (posible bloqueo de la cuenta). Revisa el número.",
      };
    case DISCONNECT.restartRequired:
      // Baileys asks for a socket restart right after pairing — this is normal.
      return { action: "retry", reason: "Reinicio requerido tras vincular.", expected: true };
    case DISCONNECT.connectionClosed:
    case DISCONNECT.connectionLost:
    case DISCONNECT.unavailableService:
      return { action: "retry", reason: "Conexión perdida; reintentando." };
    default:
      return { action: "retry", reason: "Conexión caída; reintentando." };
  }
}

/**
 * Exponential backoff with full jitter, capped. Attempt is 1-based (the first
 * reconnect after a drop is attempt 1). Jitter avoids a thundering herd when
 * many workspaces drop at once (e.g. the server's network blips).
 */
export function backoffDelay(
  attempt: number,
  opts: { baseMs?: number; capMs?: number; rng?: () => number } = {},
): number {
  const baseMs = opts.baseMs ?? 2000;
  const capMs = opts.capMs ?? 60_000;
  const rng = opts.rng ?? Math.random;
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  // Full jitter: a random point in [base, exp], never below base so we don't
  // spin, never above the cap.
  return Math.min(capMs, Math.round(baseMs + rng() * Math.max(0, exp - baseMs)));
}
