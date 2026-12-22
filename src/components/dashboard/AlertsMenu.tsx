'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, ChevronDown, Info, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DashboardAlert } from '@/types/pulse';

const TONE = { danger: 'text-danger', warning: 'text-warning', info: 'text-text-secondary' } as const;

/** Lo que pide atención hoy: el más urgente a la vista y el resto en un desplegable. */
export function AlertsMenu({ alerts, loading }: { alerts: DashboardAlert[]; loading: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (loading && alerts.length === 0) {
    return <p className="text-xs text-text-secondary mt-1 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Revisando el estudio…</p>;
  }
  if (alerts.length === 0) {
    return <p className="text-xs text-text-secondary mt-1 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" /> Todo al día, sin avisos</p>;
  }
  const first = alerts[0];
  return (
    <div ref={ref} className="relative mt-1">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="max-w-full flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors"
      >
        <AlertCircle className={cn('w-3.5 h-3.5 shrink-0', TONE[first.level])} />
        <span className="truncate">{first.text}</span>
        {alerts.length > 1 && <span className="shrink-0 font-semibold text-text-primary">+{alerts.length - 1}</span>}
        <ChevronDown className={cn('w-3.5 h-3.5 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul className="absolute left-0 top-full mt-2 z-40 w-[min(26rem,calc(100vw-2rem))] max-h-[50vh] overflow-y-auto custom-scrollbar p-1.5 rounded-xl bg-surface-elevated border border-border shadow-2xl">
          {alerts.map(alert => (
            <li key={alert.id}>
              <Link href={alert.href} onClick={() => setOpen(false)} className="flex items-start gap-2.5 px-2.5 py-2.5 rounded-lg text-[13px] text-text-primary hover:bg-surface transition-colors">
                {alert.level === 'info' ? <Info className="w-4 h-4 mt-0.5 shrink-0 text-text-secondary" /> : <AlertCircle className={cn('w-4 h-4 mt-0.5 shrink-0', TONE[alert.level])} />}
                <span className="min-w-0 break-words">{alert.text}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
