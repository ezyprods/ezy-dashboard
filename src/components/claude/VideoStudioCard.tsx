import { cn } from '@/lib/utils';
import { cuantos } from '@/lib/claude/lenguaje';
import type { EstadoVideo } from '@/lib/claude/estudio';
import type { ClaudeState } from './ClaudePage';

const GRUPOS: [EstadoVideo, string][] = [['para_revisar', 'Para revisar'], ['en_edicion', 'En edición'], ['sin_empezar', 'Sin empezar'], ['definitivo', 'Listos sin subir']];

/** El estudio de vídeo del PC de casa, tal como lo ve Claude. */
export function VideoStudioCard({ estudio }: { estudio: ClaudeState['estudio'] }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-4 md:p-5 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold text-text-primary text-base">Edición de vídeo</h2>
        {estudio && <span className={cn('text-xs font-semibold', estudio.encendido ? 'text-success' : 'text-text-secondary')}>{estudio.encendido ? 'PC encendido' : 'PC apagado'}</span>}
      </div>
      {!estudio && <p className="text-text-secondary">El PC de casa todavía no ha mandado nada. Se conecta solo al encenderlo.</p>}
      {estudio && GRUPOS.map(([estado, titulo]) => {
        const videos = estudio.videos.filter(v => v.estado === estado);
        return videos.length > 0 && (
          <div key={estado}>
            <h3 className="text-xs font-semibold text-text-secondary mb-1">{titulo}</h3>
            <ul className="space-y-1">
              {videos.map(v => (
                <li key={v.ruta} className="text-text-primary break-words">
                  {v.nombre} <span className="text-text-secondary">{[v.formato, estado === 'para_revisar' && `v${v.version}`, v.pedidos.length > 0 && cuantos(v.pedidos.length, 'cambio pedido', 'cambios pedidos')].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {estudio?.trabajos.map((t, i) => (
        <p key={i} className={cn('break-words', t.estado === 'error' ? 'text-error' : 'text-warning')}>{t.estado === 'error' ? `El PC no pudo ${t.pedido}: ${t.respuesta ?? ''}` : `En cola para el PC: ${t.pedido}`}</p>
      ))}
    </section>
  );
}
