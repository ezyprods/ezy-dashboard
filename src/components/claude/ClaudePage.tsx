'use client';

import { useCallback, useEffect, useState } from 'react';
import { ClipboardPaste, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/PageHeader';
import { cn } from '@/lib/utils';
import type { VideoEstudio } from '@/lib/claude/estudio';
import type { ResumenRegistro } from '@/lib/claude/historial';
import { ConnectionCard } from './ConnectionCard';
import { HistoryList } from './HistoryList';
import { PasteBlock } from './PasteBlock';
import { VideoStudioCard } from './VideoStudioCard';

export interface ClaudeState {
  conexion: { creada: string | null } | null;
  historial: ResumenRegistro[] | null;
  estudio: { videos: VideoEstudio[]; hecha: string; encendido: boolean; trabajos: { pedido: string; estado: string; creado: string; respuesta?: string }[] } | null;
}

/** Lo que Claude puede hacer aquí: conexión, bloques pegados a mano, historial y estudio de vídeo. */
export function ClaudePage() {
  const [state, setState] = useState<ClaudeState | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pasting, setPasting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/claude');
      if (!res.ok) throw new Error();
      setState(await res.json());
      setError(false);
    } catch { setError(true); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-5 animate-fade-in pb-6">
      <PageHeader
        title="Claude"
        description="Tu Claude puede ver y cambiar la plataforma. Aquí ves qué ha hecho y puedes deshacerlo."
        actions={
          <>
            <Button variant="outline" onClick={load} disabled={loading}><RefreshCw className={cn(loading && 'animate-spin')} /> Actualizar</Button>
            <Button onClick={() => setPasting(v => !v)} aria-expanded={pasting}><ClipboardPaste /> Pegar de Claude</Button>
          </>
        }
      />
      {pasting && <PasteBlock onApplied={load} />}
      {error && <p role="alert" className="p-3 rounded-xl bg-error/10 text-error text-sm">No se ha podido cargar. Prueba con «Actualizar».</p>}
      {!state && loading && <div className="h-64 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-accent" /></div>}
      {state && (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem] gap-4 items-start">
          <HistoryList items={state.historial} onChanged={load} />
          <div className={cn('space-y-4 min-w-0', !state.conexion?.creada && 'order-first lg:order-none')}>
            <ConnectionCard conexion={state.conexion} onChanged={load} />
            <VideoStudioCard estudio={state.estudio} />
          </div>
        </div>
      )}
    </div>
  );
}
