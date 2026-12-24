import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { meterStream, originGuard } from '@/lib/originBudget';
import { requireStudioOrPortalTool } from '@/lib/routeAuth';
import { contentDisposition } from '@/lib/serverFiles';
import { readDelivery } from '../deliver';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Una canción ya preparada, enviada por el servidor. Solo se usa para guardarla en la carpeta que
 * elige el usuario (ahí el navegador no puede bajarla de Drive). Es lo único del descargador que
 * gasta Fast Origin Transfer, así que tiene freno: si salta, la página la guarda en Descargas.
 */
export async function GET(req: Request) {
  const denied = await requireStudioOrPortalTool('downloader');
  if (denied) return denied;
  const blocked = await originGuard('downloader');
  if (blocked) return blocked;
  try {
    const file = await readDelivery(new URL(req.url).searchParams.get('id') || '');
    if (!file) return NextResponse.json({ error: 'Esta descarga ya ha caducado. Vuelve a pedir la canción.' }, { status: 404 });
    return new NextResponse(meterStream(Readable.toWeb(file.stream) as ReadableStream<Uint8Array>), {
      headers: {
        'Content-Type': file.mimeType,
        'Content-Disposition': contentDisposition(file.name),
        'Cache-Control': 'private, no-store',
        ...(file.size ? { 'Content-Length': String(file.size) } : {}),
      },
    });
  } catch (e) {
    console.error('[ytdl/file]', (e as Error)?.message || e);
    return NextResponse.json({ error: 'No se pudo enviar el archivo' }, { status: 502 });
  }
}
