'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { cn, formatRelativeTime } from '@/lib/utils';
import type { SystemStatus } from '@/types/pulse';

interface System extends SystemStatus { homeOnline: boolean; backup: { at: string; files: number } | null }
interface Drive { user: { displayName: string; emailAddress: string }; storageQuota: { limit?: string; usage?: string } }

const gb = (bytes: number) => `${(bytes / 1e9).toLocaleString('es-ES', { maximumFractionDigits: 1 })} GB`;

function Card({ title, ok, status, children, action }: { title: string; ok?: boolean; status?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-4 md:p-5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold text-text-primary">{title}</h3>
        {status && (
          <span className={cn('inline-flex items-center gap-1.5 text-xs font-semibold', ok ? 'text-success' : 'text-warning')}>
            {ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}{status}
          </span>
        )}
      </div>
      <div className="text-sm text-text-secondary space-y-2">{children}</div>
      {action}
    </section>
  );
}

function Meter({ value, max, tone }: { value: number; max: number; tone: 'ok' | 'soft' | 'hard' }) {
  const percent = Math.min(100, Math.round((value / max) * 100));
  return (
    <div role="meter" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Uso" className="h-2 rounded-full bg-border/60 overflow-hidden">
      <div className={cn('h-full rounded-full', tone === 'hard' ? 'bg-error' : tone === 'soft' ? 'bg-warning' : 'bg-accent')} style={{ width: `${Math.max(1, percent)}%` }} />
    </div>
  );
}

export function SystemTab() {
  const [system, setSystem] = useState<System | null>(null);
  const [drive, setDrive] = useState<Drive | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [copying, setCopying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [sys, drv] = await Promise.allSettled([fetch('/api/settings/system'), fetch('/api/settings/drive')]);
    if (sys.status === 'fulfilled' && sys.value.ok) setSystem(await sys.value.json());
    else setError('No se pudo leer el estado del sistema.');
    const body = drv.status === 'fulfilled' ? await drv.value.json().catch(() => null) : null;
    setDrive(body?.success ? body.data : null);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const copyNow = async () => {
    setCopying(true);
    try {
      const res = await fetch('/api/settings/backup', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'No se pudo hacer la copia');
      setSystem(prev => prev && { ...prev, backup: body.backup });
      toast.success('Copia guardada en Drive');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCopying(false);
    }
  };

  if (loading && !system) return <div className="h-64 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-accent" /></div>;

  const used = Number(drive?.storageQuota.usage || 0);
  const limit = Number(drive?.storageQuota.limit || 0);
  const vercel = system?.vercel;
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-text-primary">Sistema</h2>
          <p className="text-sm text-text-secondary mt-1">Estado de los servicios que usa la plataforma.</p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading} className="gap-2 shrink-0"><RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} /> Actualizar</Button>
      </div>
      {error && <p role="alert" className="p-3 rounded-xl bg-error/10 text-error text-sm">{error}</p>}

      <div className="grid md:grid-cols-2 gap-3">
        {vercel && (
          <Card title="Consumo de la web" ok={vercel.level === 'ok'} status={vercel.level === 'ok' ? 'Bien' : vercel.level === 'soft' ? 'Alto' : 'Casi al límite'}>
            <Meter value={vercel.used} max={vercel.limit} tone={vercel.level} />
            <p><b className="text-text-primary">{gb(vercel.used)}</b> de {gb(vercel.limit)} en los últimos 30 días.</p>
            <p className="text-xs">
              {vercel.level === 'ok'
                ? `Lo que pasa por la web se pausa solo: las herramientas a los ${gb(vercel.soft)} y los archivos a los ${gb(vercel.hard)}, para que nunca se caiga. El descargador de MP3 no gasta: sale de Drive.`
                : `${vercel.level === 'soft' ? 'Las herramientas que pasan por la web están en pausa' : 'La reproducción de archivos nuevos y esas herramientas están en pausa'}${vercel.reopensOn ? ` hasta el ${new Date(vercel.reopensOn).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}` : ''}.`}
            </p>
          </Card>
        )}
        {system && (
          <Card title="Descargador de MP3" ok={!!system.downloader?.ok && system.homeOnline} status={!system.homeOnline ? 'PC del estudio apagado' : system.downloader?.ok ? 'Funciona' : 'Con problemas'}>
            <p>PC del estudio: <b className="text-text-primary">{system.homeOnline ? 'conectado' : 'sin conexión'}</b></p>
            {system.downloader?.checkedAt && <p>Última prueba automática: {formatRelativeTime(system.downloader.checkedAt)}</p>}
            {system.downloader && !system.downloader.ok && system.downloader.error && <p className="text-xs break-words line-clamp-3">{system.downloader.error}</p>}
          </Card>
        )}
        {system && (
          <Card
            title="Copia de los datos"
            ok={!!system.backup}
            status={system.backup ? 'Al día' : 'Pendiente'}
            action={<Button variant="outline" size="sm" onClick={copyNow} disabled={copying} className="gap-2">{copying && <Loader2 className="w-4 h-4 animate-spin" />}{copying ? 'Copiando…' : 'Hacer copia ahora'}</Button>}
          >
            <p>{system.backup ? `Última copia: ${formatRelativeTime(system.backup.at)} (${system.backup.files} archivos de datos).` : 'La primera se hace sola esta noche.'}</p>
            <p className="text-xs">Cada semana se guardan fichas, matrices, pagos y portales en Drive, en 00_SISTEMA/copias. No incluye los audios.</p>
          </Card>
        )}
        <Card title="Google Drive" ok={!!drive} status={drive ? 'Conectado' : loading ? undefined : 'Sin conexión'} action={!drive && !loading ? <Button variant="outline" size="sm" onClick={() => { window.location.href = '/api/auth/google-token'; }}>Volver a conectar</Button> : undefined}>
          {drive && (
            <>
              {limit > 0 && <Meter value={used} max={limit} tone={used / limit > 0.95 ? 'hard' : used / limit > 0.8 ? 'soft' : 'ok'} />}
              <p><b className="text-text-primary">{gb(used)}</b>{limit > 0 ? ` de ${gb(limit)} · ${gb(limit - used)} libres` : ' usados'}</p>
              <p className="text-xs truncate">{drive.user.emailAddress}</p>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
