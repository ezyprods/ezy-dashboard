'use client';

import { useState } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import type { Respuesta } from '@/lib/claude/motor';

/** Pegar un bloque de cualquier chat de Claude: primero enseña qué haría y luego se aplica. */
export function PasteBlock({ onApplied }: { onApplied: () => void }) {
  const [texto, setTexto] = useState('');
  const [r, setR] = useState<Respuesta | null>(null);
  const [busy, setBusy] = useState(false);
  const vista = r && (r.estado === 'ensayo' || r.estado === 'confirmar') ? r : null;

  const enviar = async (codigo?: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/claude/bloque', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, codigo }) });
      const datos = await res.json() as Respuesta;
      setR(datos);
      if (datos.estado === 'confirmar') toast.info('Ha cambiado algo desde que lo viste: revísalo otra vez');
      if (datos.estado === 'hecho') { toast.success(datos.repetido ? 'Ya estaba aplicado' : 'Aplicado'); setTexto(''); onApplied(); }
    } catch { setR({ estado: 'error', error: 'Sin conexión. Puedes repetirlo: el mismo bloque nunca se aplica dos veces.' }); }
    finally { setBusy(false); }
  };

  return (
    <section className="rounded-2xl border border-border bg-surface p-4 md:p-5 space-y-3">
      <label htmlFor="bloque-claude" className="font-semibold text-text-primary block">Pega aquí la respuesta de Claude</label>
      <textarea
        id="bloque-claude"
        value={texto}
        onChange={e => { setTexto(e.target.value); setR(null); }}
        rows={6}
        spellCheck={false}
        placeholder="Puedes pegar el mensaje entero: se busca solo el bloque que hay dentro."
        className="w-full rounded-xl border border-border bg-surface-elevated p-3 text-base md:text-sm font-mono text-text-primary placeholder:font-sans placeholder:text-text-secondary/70 focus:outline-none focus:ring-2 focus:ring-accent"
      />
      {r?.estado === 'error' && <p role="alert" className="p-3 rounded-xl bg-error/10 text-error text-sm whitespace-pre-line break-words">{r.error}</p>}
      {r && r.estado !== 'error' && (
        <div className="rounded-xl bg-surface-elevated p-3 space-y-2 text-sm" aria-live="polite">
          <p className="font-semibold text-text-primary">{r.estado === 'hecho' ? 'Hecho' : 'Esto es lo que haría. Todavía no se ha tocado nada.'}</p>
          <ul className="space-y-1.5 text-text-secondary">
            {r.lineas.map((l, i) => <li key={i} className="flex gap-2"><Check className="w-4 h-4 mt-0.5 shrink-0 text-accent" /><span className="min-w-0 break-words">{l}</span></li>)}
            {r.avisos.map((l, i) => <li key={`a${i}`} className="flex gap-2 text-warning"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span className="min-w-0 break-words">{l}</span></li>)}
          </ul>
          {vista && vista.sensibles.length > 0 && <p className="text-warning">Míralo bien: {vista.sensibles.join('; ')}.{vista.sinDeshacer.length ? ' Hay cosas que no se pueden deshacer.' : ''}</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {vista
          ? <Button onClick={() => enviar(vista.codigo)} disabled={busy || vista.bloque.prueba}>{busy && <Loader2 className="animate-spin" />}{vista.bloque.prueba ? 'Era solo una prueba' : 'Aplicar'}</Button>
          : <Button onClick={() => enviar()} disabled={busy || !texto.trim()}>{busy && <Loader2 className="animate-spin" />}Ver qué haría</Button>}
        {(texto || r) && <Button variant="ghost" onClick={() => { setTexto(''); setR(null); }} disabled={busy}>Limpiar</Button>}
      </div>
    </section>
  );
}
