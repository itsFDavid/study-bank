import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export interface SessionUser {
  id: string;
  /** true = usuario temporal (sin Google). Puede resolver bancos públicos, nada más. */
  isGuest: boolean;
}

/** Devuelve el usuario de la sesión (Google o invitado) o null si no hay sesión. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await getServerSession(authOptions);
  const id = session?.user?.id;
  if (!id) return null;
  return { id, isGuest: Boolean(session.user.isGuest) };
}
