import { NextResponse } from 'next/server';
import { readPulse } from '@/lib/pulse';
import { requireStudio } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

/** Avisos del panel de inicio (fechas, caducidades, cobros, fallos) y estado de los servicios. */
export async function GET() {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    return NextResponse.json(await readPulse());
  } catch (error) {
    console.error('API /dashboard/pulse GET error:', error);
    return NextResponse.json({ error: 'No se pudieron leer los avisos', details: (error as Error).message }, { status: 500 });
  }
}
