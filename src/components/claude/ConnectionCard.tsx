'use client';

import { useState } from 'react';
import { CheckCircle2, Copy, FileText, Loader2, Plug } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { INSTRUCCIONES_PROYECTO } from '@/lib/claude/instrucciones';
import { customConfirm } from '@/lib/dialog';

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });

/** Dirección privada del conector: se crea aquí, se enseña una vez y se puede cambiar o anular. */
export function ConnectionCard({ conexion, onChanged }: { conexion: { creada: string | null } | null; onChanged: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creada = conexion?.creada;

  const crear = async () => {
    if (creada && !(await customConfirm('La dirección que tienes ahora dejará de funcionar y habrá que cambiarla en Claude.', '¿Crear otra dirección?'))) return;
    setBusy(true);
    try {
      const res = await fetch('/api/claude/conexion', { method: 'POST' });
      if (!res.ok) throw new Error();
      setUrl((await res.json()).url);
      onChanged();
    } catch { toast.error('No se ha podido crear la dirección'); }
    finally { setBusy(false); }
  };
  const quitar = async () => {
    if (!(await customConfirm('Claude dejará de ver y de cambiar la plataforma hasta que crees otra dirección.', '¿Desconectar Claude?'))) return;
    setBusy(true);
    try {
      const res = await fetch('/api/claude/conexion', { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setUrl(null);
      toast.success('Claude desconectado');
      onChanged();
    } catch { toast.error('No se ha podido desconectar'); }
    finally { setBusy(false); }
  };
  const copiar = async (texto: string, hecho: string) => {
    try { await navigator.clipboard.writeText(texto); toast.success(hecho); }
    catch { toast.error('El navegador no ha dejado copiar'); }
  };

  return (
    <section className="rounded-2xl border border-border bg-surface p-4 md:p-5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold text-text-primary">Conexión</h2>
        {creada && <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-success"><CheckCircle2 className="w-4 h-4" />Activa</span>}
      </div>
      {!conexion && <p className="text-sm text-error">No se ha podido comprobar la conexión.</p>}
      {url ? (
        <div className="space-y-3 text-sm text-text-secondary">
          <p>Solo se enseña esta vez. Es como una llave: no la compartas.</p>
          <code className="block p-3 rounded-xl bg-surface-elevated text-text-primary text-xs break-all select-all">{url}</code>
          <Button onClick={() => copiar(url, 'Dirección copiada')} className="w-full"><Copy /> Copiar dirección</Button>
          <ol className="list-decimal pl-5 space-y-1">
            <li>En claude.ai abre Ajustes y entra en Conectores.</li>
            <li>Pulsa «Añadir conector personalizado».</li>
            <li>Nombre: EZY. Pega la dirección y guarda.</li>
            <li>Pega las instrucciones al final de las de tu proyecto VIDA.</li>
          </ol>
        </div>
      ) : (
        <p className="text-sm text-text-secondary">
          {creada ? `Dirección creada el ${fecha(creada)}. Si la pierdes o crees que alguien la tiene, crea otra.` : 'Crea la dirección privada y pégala en Claude como conector.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {creada && <Button variant="outline" className="w-full" onClick={() => copiar(INSTRUCCIONES_PROYECTO, 'Instrucciones copiadas')}><FileText /> Copiar instrucciones</Button>}
        {!url && <Button variant={creada ? 'outline' : 'default'} onClick={crear} disabled={busy || !conexion}>{busy ? <Loader2 className="animate-spin" /> : <Plug />}{creada ? 'Crear otra' : 'Crear dirección'}</Button>}
        {creada && <Button variant="ghost" onClick={quitar} disabled={busy}>Desconectar</Button>}
      </div>
    </section>
  );
}
