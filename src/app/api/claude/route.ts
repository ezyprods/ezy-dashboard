import { NextResponse } from 'next/server';
import { requireStudio } from '@/lib/routeAuth';
import { leerConexion } from '@/lib/claude/conexion';
import { leerEstudio, pcEncendido, trabajosAbiertos } from '@/lib/claude/estudio';
import { historialDrive } from '@/lib/claude/historial';

export const dynamic = 'force-dynamic';

/** Lo que enseña la página Claude: conexión, historial y estudio de vídeo. */
export async function GET() {
  const denied = await requireStudio();
  if (denied) return denied;
  const [conexion, historial, foto, trabajos] = await Promise.allSettled([leerConexion(), historialDrive.lista(60), leerEstudio(), trabajosAbiertos()]);
  const v = <T,>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : undefined);
  const estudio = v(foto);
  return NextResponse.json({
    conexion: conexion.status === 'fulfilled' ? { creada: conexion.value?.creada ?? null } : null,
    historial: v(historial) ?? null,
    estudio: estudio ? { videos: estudio.videos, hecha: estudio.hecha, encendido: pcEncendido(estudio), trabajos: v(trabajos) ?? [] } : null,
  });
}
