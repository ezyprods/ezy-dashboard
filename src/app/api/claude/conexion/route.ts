import { NextResponse } from 'next/server';
import { requireStudio } from '@/lib/routeAuth';
import { crearConexion, quitarConexion } from '@/lib/claude/conexion';

export const dynamic = 'force-dynamic';

/** Crea la dirección del conector (anula la anterior). Es la única vez que se enseña. */
export async function POST(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  const { clave, creada } = await crearConexion();
  return NextResponse.json({ url: `${new URL(request.url).origin}/api/mcp/${clave}`, creada }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE() {
  const denied = await requireStudio();
  if (denied) return denied;
  await quitarConexion();
  return NextResponse.json({ ok: true });
}
