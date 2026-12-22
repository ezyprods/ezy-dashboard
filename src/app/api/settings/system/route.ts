import { NextResponse } from 'next/server';
import { lastBackup } from '@/lib/backup';
import { readSystemStatus } from '@/lib/pulse';
import { isHomeOnline } from '@/app/api/tools/ytdl/home';
import { requireStudio } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

/** Consumo de Vercel, última comprobación del descargador y si el PC de casa está conectado. */
export async function GET() {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const [status, homeOnline, backup] = await Promise.all([readSystemStatus(), isHomeOnline(), lastBackup()]);
    return NextResponse.json({ ...status, homeOnline, backup });
  } catch (error) {
    return NextResponse.json({ error: 'No se pudo leer el estado del sistema', details: (error as Error).message }, { status: 500 });
  }
}
