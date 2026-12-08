"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { Play, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";

interface StartQuizButtonProps {
  bankId: string;
  /** El servidor ya sabe si hay sesión (Google o invitado). */
  hasSession: boolean;
  /** Ya tiene un intento en curso: se retoma en vez de empezar uno nuevo. */
  hasActiveSession?: boolean;
  /** Banco sin preguntas. */
  disabled?: boolean;
}

/**
 * Con sesión: entra directo al cuestionario.
 * Sin sesión (banco público): crea un usuario temporal único y entra.
 */
export default function StartQuizButton({
  bankId,
  hasSession,
  hasActiveSession = false,
  disabled = false,
}: StartQuizButtonProps) {
  const [loading, setLoading] = useState(false);

  if (disabled) {
    return (
      <button
        disabled
        className="bg-slate-200 text-slate-400 px-5 py-2 rounded text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-not-allowed border border-slate-300/60 shadow-sm"
      >
        <Lock size={12} /> Sin preguntas
      </button>
    );
  }

  const handleStart = async () => {
    setLoading(true);
    try {
      if (!hasSession) {
        const res = await signIn("guest", { redirect: false });
        if (!res || res.error || !res.ok) {
          toast.error(
            "No se pudo crear tu sesión temporal. Intenta de nuevo en un momento.",
          );
          setLoading(false);
          return;
        }
      }
      // Navegación completa a propósito: garantiza que el servidor lea la cookie recién creada
      // y que no se reutilice una respuesta cacheada del router (que redirigía al banco).
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/bank/${bankId}/quiz`);
    } catch {
      toast.error("No se pudo iniciar el cuestionario.");
      setLoading(false);
    }
  };

  return (
    <button
      onClick={handleStart}
      disabled={loading}
      title={hasSession ? undefined : "No necesitas cuenta: se crea un usuario temporal"}
      className="bg-blue-900 hover:bg-blue-800 disabled:bg-blue-900/60 text-white px-5 py-2 rounded text-xs font-bold uppercase tracking-wider shadow-sm flex items-center gap-2 transition-colors"
    >
      {loading ? (
        <Loader2 size={12} className="animate-spin" />
      ) : (
        <Play size={12} className="fill-white" />
      )}
      {hasActiveSession ? "Continuar cuestionario" : "Iniciar cuestionario"}
    </button>
  );
}
