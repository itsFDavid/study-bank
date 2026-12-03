"use client";

import { useState, type ReactNode } from "react";
import { PlusCircle, Settings, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";

type TabId = "new" | "settings" | "reviews";

interface OwnerTabsProps {
  newItem: ReactNode;
  settings: ReactNode;
  reviews: ReactNode;
  reviewCount: number;
}

/**
 * Panel izquierdo del owner. Los paneles permanecen montados (solo se ocultan)
 * para no perder lo que se está escribiendo en el formulario al cambiar de tab.
 */
export default function OwnerTabs({
  newItem,
  settings,
  reviews,
  reviewCount,
}: OwnerTabsProps) {
  const [active, setActive] = useState<TabId>("new");

  const tabs: { id: TabId; label: string; icon: ReactNode; badge?: number }[] = [
    { id: "new", label: "Nuevo ítem", icon: <PlusCircle size={14} /> },
    { id: "settings", label: "Configuración", icon: <Settings size={14} /> },
    {
      id: "reviews",
      label: "Reseñas",
      icon: <MessageSquare size={14} />,
      badge: reviewCount,
    },
  ];

  const panels: Record<TabId, ReactNode> = {
    new: newItem,
    settings,
    reviews,
  };

  return (
    <div className="flex flex-col lg:flex-1 lg:min-h-0">
      <div
        role="tablist"
        aria-label="Panel del banco"
        className="flex flex-shrink-0 border-b border-slate-200 bg-slate-50/60"
      >
        {tabs.map((tab) => {
          const isActive = active === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={isActive}
              aria-controls={`panel-${tab.id}`}
              onClick={() => setActive(tab.id)}
              className={cn(
                "flex-1 flex items-center justify-center gap-1.5 px-3 py-3 text-[11px] font-bold uppercase tracking-wider border-b-2 transition-colors",
                isActive
                  ? "border-slate-900 text-slate-900 bg-white"
                  : "border-transparent text-slate-400 hover:text-slate-700",
              )}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className="font-mono text-[10px] bg-slate-100 text-slate-500 rounded px-1.5">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            role="tabpanel"
            id={`panel-${tab.id}`}
            aria-labelledby={`tab-${tab.id}`}
            hidden={active !== tab.id}
          >
            {panels[tab.id]}
          </div>
        ))}
      </div>
    </div>
  );
}
