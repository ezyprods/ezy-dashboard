import { NextResponse } from 'next/server';
import { createBackup } from '@/lib/backup';
import { requireStudio } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Hace ahora mismo una copia de los datos en Drive (la automática es semanal). */
export async function POST() {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    return NextResponse.json({ backup: await createBackup() });
  } catch (error) {
    console.error('API /settings/backup error:', error);
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
