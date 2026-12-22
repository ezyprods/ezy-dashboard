import { NextRequest, NextResponse } from 'next/server';
import { originGuard, meterStream, meterBuffer } from '@/lib/originBudget';
import { stemsTasks } from '../state';
import path from 'path';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';

import { requireStudioOrPortalTool } from '@/lib/routeAuth';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const denied = await requireStudioOrPortalTool('stems');
  if (denied) return denied;
  const blocked = await originGuard('tools');
  if (blocked) return blocked;
  try {
    const taskId = req.nextUrl.searchParams.get('taskId');
    const stem = req.nextUrl.searchParams.get('stem') as 'vocals' | 'drums' | 'bass' | 'other' | null;
    const directUrl = req.nextUrl.searchParams.get('url');
    const queryFilename = req.nextUrl.searchParams.get('filename');

    const validStems = ['vocals', 'drums', 'bass', 'other'];
    if (stem && !validStems.includes(stem)) {
      return NextResponse.json({ error: 'Pista no válida' }, { status: 400 });
    }

    const isDownload = req.nextUrl.searchParams.get('download') === 'true';

    // Helper para Content-Disposition seguro con RFC 5987 (Unicode / emojis / tildes)
    const getSafeDisposition = (rawName: string, stemName: string) => {
      const base = rawName.replace(/\.[^/.]+$/, "").trim() || 'stem';
      const cleanAscii = base.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '') || 'audio';
      const fullAscii = `${cleanAscii}_${stemName}.wav`;
      const fullUtf8 = encodeURIComponent(`${base}_${stemName}.wav`);
      return `attachment; filename="${fullAscii}"; filename*=UTF-8''${fullUtf8}`;
    };

    const safeName = queryFilename || (taskId ? stemsTasks.get(taskId)?.filename : null) || 'audio';

    // Only Replicate delivery URLs may be proxied (prevents using this endpoint as an open proxy)
    const isAllowedCloudUrl = (u: string | null | undefined) => {
      if (!u) return false;
      try {
        const { protocol, hostname } = new URL(u);
        return protocol === 'https:' && (hostname === 'replicate.delivery' || hostname.endsWith('.replicate.delivery') || hostname.endsWith('.replicate.com'));
      } catch {
        return false;
      }
    };
    if (directUrl && !isAllowedCloudUrl(directUrl)) {
      return NextResponse.json({ error: 'URL no permitida' }, { status: 400 });
    }

    const targetCloudUrl = directUrl || (taskId && stem ? stemsTasks.get(taskId)?.stems?.[stem] : null);

    // CASO 1 & 2: Procesamiento Cloud (directUrl o task en memoria)
    if (targetCloudUrl && stem) {
      if (isDownload) {
        try {
          const remoteRes = await fetch(targetCloudUrl);
          if (remoteRes.ok && remoteRes.body) {
            const contentType = remoteRes.headers.get('content-type') || 'audio/wav';
            const headers: Record<string, string> = {
              'Content-Type': contentType,
              'Content-Disposition': getSafeDisposition(safeName, stem),
            };
            const contentLength = remoteRes.headers.get('content-length');
            if (contentLength) headers['Content-Length'] = contentLength;

            return new NextResponse(meterStream(remoteRes.body) as any, { status: 200, headers });
          }
        } catch (fetchErr) {
          console.error('[Stream] Error streaming remote cloud stem:', fetchErr);
        }
      }
      return NextResponse.redirect(targetCloudUrl);
    }

    if (!taskId || !stem) {
      return NextResponse.json({ error: 'Faltan parámetros' }, { status: 400 });
    }

    const task = stemsTasks.get(taskId);
    if (!task) {
      return NextResponse.json({ error: 'Tarea no encontrada' }, { status: 404 });
    }

    // CASO 3: Procesamiento Local
    if (task.outputDir) {
      const filePath = path.join(task.outputDir, `${stem}.wav`);

      if (!existsSync(filePath)) {
        return NextResponse.json({ error: 'Archivo no encontrado' }, { status: 404 });
      }

      const buffer = await readFile(filePath);

      const range = req.headers.get('range');
      if (range && !isDownload) {
        const parts = range.replace(/bytes=/, '').split('-');
        const size = buffer.length;
        let start = parseInt(parts[0], 10);
        let end = parts[1] ? parseInt(parts[1], 10) : size - 1;
        if (isNaN(start)) {
          // Suffix range: "bytes=-500" → last 500 bytes
          const suffix = parseInt(parts[1], 10) || 0;
          start = Math.max(0, size - suffix);
          end = size - 1;
        }
        end = Math.min(isNaN(end) ? size - 1 : end, size - 1);
        if (start > end || start >= size) {
          return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
        }
        const chunkSize = (end - start) + 1;
        const sliced = buffer.subarray(start, end + 1);

        return new NextResponse(meterBuffer(sliced), {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${buffer.length}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunkSize.toString(),
            'Content-Type': 'audio/wav'
          }
        });
      }

      const headers: Record<string, string> = {
        'Content-Type': 'audio/wav',
        'Content-Length': buffer.length.toString(),
        'Accept-Ranges': 'bytes'
      };

      if (isDownload) {
        headers['Content-Disposition'] = getSafeDisposition(safeName, stem);
      }

      return new NextResponse(meterBuffer(buffer), {
        status: 200,
        headers
      });
    }

    return NextResponse.json({ error: 'Las pistas aún no están listas' }, { status: 404 });

  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
