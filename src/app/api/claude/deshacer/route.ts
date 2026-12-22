import { NextResponse } from 'next/server';
import { requireStudio } from '@/lib/routeAuth';
import { entorno } from '@/lib/claude/entorno';
import { deshacer } from '@/lib/claude/motor';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const { id } = await request.json();
    return NextResponse.json(await deshacer(String(id || ''), entorno()));
  } catch (err) {
    console.error('[api/claude/deshacer]', err);
    return NextResponse.json({ ok: false, texto: `No se ha podido deshacer: ${(err as Error).message}` }, { status: 502 });
  }
}
