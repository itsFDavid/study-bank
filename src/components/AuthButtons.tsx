"use client";

import { signIn, signOut, useSession } from "next-auth/react";
import { LogIn, LogOut, User as UserIcon } from "lucide-react";
import Image from "next/image";

export default function AuthButtons() {
  const { data: session, status } = useSession();

  // Función para manejar el cierre de sesión y forzar la recarga
  const handleLogout = async () => {
    await signOut({ redirect: false });
    window.location.href = "/";
  };

  if (status === "loading") {
    return <div className="w-8 h-8 rounded-full bg-slate-100 animate-pulse" />;
  }

  if (session?.user) {
    const isGuest = session.user.isGuest;
    return (
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 pl-2 pr-3 py-1 rounded-full shadow-sm">
          {session.user.image ? (
            <Image
              src={session.user.image}
              alt={session.user.name || "User profile"}
              width={24}
              height={24}
              className="rounded-full border border-slate-300"
            />
          ) : (
            <div className="w-6 h-6 bg-slate-200 rounded-full flex items-center justify-center text-slate-600">
              <UserIcon size={12} />
            </div>
          )}
          <span className="text-xs font-semibold text-slate-700 tracking-tight max-w-[120px] truncate">
            {session.user.name}
          </span>
          {isGuest && (
            <span className="text-[9px] font-bold uppercase tracking-wider text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
              Temporal
            </span>
          )}
        </div>

        {isGuest && (
          <button
            onClick={() => signIn("google")}
            className="bg-slate-950 hover:bg-slate-800 text-white px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider rounded-md transition-colors flex items-center gap-1.5 shadow-sm"
            title="Inicia sesión para crear tus propios bancos y dejar reseñas"
          >
            <LogIn size={12} />
            Google
          </button>
        )}

        <button
          onClick={handleLogout}
          className="text-slate-400 hover:text-rose-600 p-2 rounded-md hover:bg-rose-50/50 transition-colors"
          title="Sign Out"
        >
          <LogOut size={16} />
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={() => signIn("google")}
      className="bg-slate-950 hover:bg-slate-800 text-white px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-md transition-colors flex items-center gap-2 shadow-sm"
    >
      <LogIn size={14} />
      Sign In with Google
    </button>
  );
}
