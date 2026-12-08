/** Máximo de preguntas por simulacro. */
export const QUIZ_SIZE = 60;

/**
 * Margen tras `expiresAt` para aceptar el envío del cliente (latencia + desfase de reloj).
 * Pasado este margen, el servidor ignora lo que mande el cliente y califica
 * solo el último progreso que él mismo guardó.
 */
export const QUIZ_GRACE_MS = 20_000;

export function isPastDeadline(expiresAt: Date | null, now: number = Date.now()): boolean {
  return expiresAt !== null && now > expiresAt.getTime() + QUIZ_GRACE_MS;
}

/** Segundos restantes según el reloj del servidor, o null si no hay límite. */
export function secondsRemaining(expiresAt: Date | null, now: number = Date.now()): number | null {
  if (expiresAt === null) return null;
  return Math.max(0, Math.ceil((expiresAt.getTime() - now) / 1000));
}
