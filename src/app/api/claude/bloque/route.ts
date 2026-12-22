import { NextResponse } from 'next/server';
import { requireStudio } from '@/lib/routeAuth';
import { entorno } from '@/lib/claude/entorno';
import { historialDrive } from '@/lib/claude/historial';
import { aplicar } from '@/lib/claude/motor';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Un bloque del historial, con lo que hizo. */
export async function GET(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  const r = await historialDrive.buscar(new URL(request.url).searchParams.get('id') || '').catch(() => null);
  if (!r) return NextResponse.json({ error: 'No está en el historial' }, { status: 404 });
  const { lineas, avisos, error, deshecho } = r;
  return NextResponse.json({ lineas, avisos, error, deshecho });
}

/** «Pegar de Claude»: { texto } lo ensaya; { texto, codigo } lo aplica. */
export async function POST(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const { texto, codigo } = await request.json();
    if (typeof texto !== 'string' || texto.length > 200_000) return NextResponse.json({ estado: 'error', error: 'Pega el texto de Claude.' }, { status: 400 });
    return NextResponse.json(await aplicar(texto, entorno(), { origen: 'web', codigo: typeof codigo === 'string' ? codigo : undefined, soloEnsayo: !codigo }));
  } catch (err) {
    console.error('[api/claude/bloque]', err);
    return NextResponse.json({ estado: 'error', error: `No se ha podido leer Google Drive: ${(err as Error).message}` }, { status: 502 });
  }
}
