"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";

const STAR_COUNT = 5;
const STEP = 0.5;

const LABELS: [number, string][] = [
  [1, "Muy mala"],
  [2, "Mala"],
  [3, "Regular"],
  [4, "Buena"],
  [4.5, "Muy buena"],
  [5, "Excelente"],
];

export function ratingLabel(value: number): string {
  if (value <= 0) return "Sin calificar";
  return LABELS.find(([max]) => value <= max)?.[1] ?? "Excelente";
}

/** Una estrella con relleno parcial (0 a 1): la mitad es simplemente 0.5. */
function PartialStar({ fill, size }: { fill: number; size: number }) {
  const pct = Math.max(0, Math.min(1, fill)) * 100;
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      <Star
        size={size}
        strokeWidth={1.75}
        className="absolute inset-0 text-slate-300 fill-slate-100"
      />
      <span
        className="absolute inset-y-0 left-0 overflow-hidden"
        style={{ width: `${pct}%` }}
      >
        <Star
          size={size}
          strokeWidth={1.75}
          className="text-amber-500 fill-amber-400"
          style={{ minWidth: size }}
        />
      </span>
    </span>
  );
}

function Stars({ value, size }: { value: number; size: number }) {
  return (
    <span className="inline-flex items-center" aria-hidden="true">
      {Array.from({ length: STAR_COUNT }, (_, i) => (
        <PartialStar key={i} size={size} fill={value - i} />
      ))}
    </span>
  );
}

interface StarRatingProps {
  value: number;
  /** Si se omite, es solo lectura. */
  onChange?: (value: number) => void;
  size?: number;
  /** Muestra el número (y la etiqueta en modo editable). */
  showValue?: boolean;
  className?: string;
}

/**
 * Estrellas de calificación. En modo editable: clic en la mitad izquierda de una
 * estrella = media, mitad derecha = completa. Muestra vista previa al pasar el cursor
 * y se maneja con teclado (←/→, Inicio, Fin).
 */
export default function StarRating({
  value,
  onChange,
  size = 18,
  showValue = false,
  className,
}: StarRatingProps) {
  const [hover, setHover] = useState<number | null>(null);

  if (!onChange) {
    return (
      <span
        className={cn("inline-flex items-center gap-1.5", className)}
        role="img"
        aria-label={`${value.toFixed(1)} de 5 estrellas`}
      >
        <Stars value={value} size={size} />
        {showValue && (
          <span className="text-xs font-mono font-bold text-slate-700">
            {value.toFixed(1)}
          </span>
        )}
      </span>
    );
  }

  const fromPointer = (clientX: number, el: HTMLElement): number => {
    const rect = el.getBoundingClientRect();
    const ratio = (clientX - rect.left) / rect.width;
    const raw = Math.ceil(ratio * STAR_COUNT * (1 / STEP)) * STEP;
    return Math.min(STAR_COUNT, Math.max(STEP, raw));
  };

  const shown = hover ?? value;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(STAR_COUNT, (value || 0) + STEP);
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(STEP, (value || 0) - STEP);
    if (e.key === "Home") next = STEP;
    if (e.key === "End") next = STAR_COUNT;
    if (next !== null) {
      e.preventDefault();
      onChange(next);
    }
  };

  return (
    <div className={cn("inline-flex items-center gap-3", className)}>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Calificación"
        aria-valuemin={0}
        aria-valuemax={STAR_COUNT}
        aria-valuenow={value}
        aria-valuetext={value > 0 ? `${value.toFixed(1)} de 5 estrellas` : "Sin calificar"}
        onPointerMove={(e) => setHover(fromPointer(e.clientX, e.currentTarget))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => onChange(fromPointer(e.clientX, e.currentTarget))}
        onKeyDown={handleKeyDown}
        className="cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-slate-900/30 touch-none select-none"
      >
        <Stars value={shown} size={size} />
      </div>
      {showValue && (
        <span className="flex flex-col leading-tight min-w-[4.5rem]">
          <span className="text-sm font-mono font-bold text-slate-900">
            {shown > 0 ? shown.toFixed(1) : "—"}
          </span>
          <span className="text-[10px] uppercase tracking-wider text-slate-400">
            {ratingLabel(shown)}
          </span>
        </span>
      )}
    </div>
  );
}
