import { NextResponse } from 'next/server';
import { requireStudioOrPortalTool } from '@/lib/routeAuth';
import { homeStatus } from '../home';

export const dynamic = 'force-dynamic';

/** ¿Se pueden bajar ya las canciones en espera? Lo consulta la página mientras tenga alguna. */
export async function GET() {
  const denied = await requireStudioOrPortalTool('downloader');
  if (denied) return denied;
  const { online, limitedUntil } = await homeStatus();
  return NextResponse.json({ online, limitedUntil }, { headers: { 'Cache-Control': 'no-store' } });
}
