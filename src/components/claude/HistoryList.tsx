'use client';

import { useState } from 'react';
import { ChevronDown, Loader2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { customConfirm } from '@/lib/dialog';
import { cn, formatRelativeTime } from '@/lib/utils';
import type { ResumenRegistro } from '@/lib/claude/historial';

interface Detalle { lineas: string[]; avisos: string[]; error?: string; deshecho?: { hechas: string[]; fallos: string[] } }
const ESTADO: Record<ResumenRegistro['estado'], { texto: string; clase: string } | null> = {
  hecho: null,
  deshecho: { texto: 'Deshecho', clase: 'text-text-secondary' },
  fallido: { texto: 'Falló', clase: 'text-error' },
  en_curso: { texto: 'A medias', clase: 'text-warning' },
};

const CORTOS = 8;

/** Lo que ha hecho Claude, lo último primero. Cada bloque se abre y se puede deshacer. */
export function HistoryList({ items, onChanged }: { items: ResumenRegistro[] | null; onChanged: () => void }) {
  const [ahora] = useState(() => Date.now());
  const [todo, setTodo] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [detalles, setDetalles] = useState<Record<string, Detalle | 'error'>>({});
  const [deshaciendo, setDeshaciendo] = useState<string | null>(null);

  const abrir = async (id: string) => {
    setAbierto(v => (v === id ? null : id));
    if (detalles[id] && detalles[id] !== 'error') return;
    let d: Detalle | 'error' = 'error';
    try {
      const res = await fetch(`/api/claude/bloque?id=${encodeURIComponent(id)}`);
      if (res.ok) d = await res.json();
    } catch { /* se enseña como error */ }
    setDetalles(prev => ({ ...prev, [id]: d }));
  };
  const deshacer = async (x: ResumenRegistro) => {
    if (!(await customConfirm(`«${x.resumen}» volverá a como estaba. Lo que hayas cambiado tú después no se toca.`, '¿Deshacer?'))) return;
    setDeshaciendo(x.id);
    try {
      const { ok, texto } = await fetch('/api/claude/deshacer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: x.id }) }).then(r => r.json());
      if (ok) toast.success(texto.includes('⚠') ? 'Deshecho, menos lo que cambió después' : 'Deshecho'); else toast.error(texto);
      setDetalles(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== x.id)));
      setAbierto(null);
      onChanged();
    } catch { toast.error('No se ha podido deshacer'); }
    finally { setDeshaciendo(null); }
  };

  return (
    <section className="rounded-2xl border border-border bg-surface p-4 md:p-5 min-w-0">
      <h2 className="font-semibold text-text-primary mb-2">Lo que ha hecho</h2>
      {!items && <p className="text-sm text-error">No se ha podido leer el historial.</p>}
      {items?.length === 0 && <p className="text-sm text-text-secondary">Todavía nada. Cuando Claude cambie algo, saldrá aquí.</p>}
      <ul className="divide-y divide-border">
        {items?.slice(0, todo ? undefined : CORTOS).map(x => {
          const d = detalles[x.id];
          // Un bloque tarda segundos: si lleva más de dos minutos es que se cortó
          const estado = x.estado === 'en_curso' && ahora - Date.parse(x.fecha) < 130_000 ? { texto: 'Aplicándose', clase: 'text-text-secondary' } : ESTADO[x.estado];
          return (
            <li key={x.id}>
              <button type="button" onClick={() => abrir(x.id)} aria-expanded={abierto === x.id} className="w-full min-h-14 py-2.5 flex items-center gap-3 text-left">
                <span className="flex-1 min-w-0">
                  <span className={cn('block text-sm font-medium text-text-primary break-words', x.estado === 'deshecho' && 'line-through opacity-60')}>{x.resumen}</span>
                  <span className="block text-xs text-text-secondary mt-0.5">
                    {formatRelativeTime(x.fecha)} · {x.acciones} {x.acciones === 1 ? 'cambio' : 'cambios'}{estado && <> · <span className={estado.clase}>{estado.texto}</span></>}
                  </span>
                </span>
                <ChevronDown className={cn('w-4 h-4 shrink-0 text-text-secondary transition-transform', abierto === x.id && 'rotate-180')} />
              </button>
              {abierto === x.id && (
                <div className="pb-4 space-y-3 text-sm text-text-secondary">
                  {!d && <Loader2 className="w-4 h-4 animate-spin text-accent" />}
                  {d === 'error' && <p className="text-error">No se ha podido leer.</p>}
                  {d && d !== 'error' && (
                    <>
                      <ul className="space-y-1 list-disc pl-5">{d.lineas.map((l, i) => <li key={i} className="break-words">{l}</li>)}</ul>
                      {[...d.avisos, ...(d.deshecho?.fallos ?? []), ...(d.error ? [d.error] : [])].map((a, i) => <p key={i} className="text-warning break-words">{a}</p>)}
                    </>
                  )}
                  {x.estado === 'hecho' && (
                    <Button variant="outline" size="sm" onClick={() => deshacer(x)} disabled={!!deshaciendo}>
                      {deshaciendo === x.id ? <Loader2 className="animate-spin" /> : <Undo2 />} Deshacer
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!todo && items && items.length > CORTOS && <Button variant="ghost" size="sm" className="mt-2" onClick={() => setTodo(true)}>Ver los {items.length}</Button>}
    </section>
  );
}
