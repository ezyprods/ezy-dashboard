import { NextResponse, NextRequest } from 'next/server';
import { originGuard, meterStream } from '@/lib/originBudget';
import { getGoogleAccessToken } from '@/lib/googleTokenCache';
import { boundedRange } from '@/lib/boundedRange';
import { getDriveService } from '@/lib/drive';
import { applyPrivacy, checkPublicFileAccess } from '@/lib/driveScope';
import { hasStudioAccess } from '@/lib/routeAuth';
import { isSystemFile } from '@/lib/constants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public (the artist portal and /previews use it), but only for files inside the studio folder
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ fileId: string }> }
) {
  const { fileId } = await params;
  const access = await checkPublicFileAccess(fileId);
  if (access.denied) return access.denied;
  return applyPrivacy(await serveFile(request, fileId), access);
}

const MB = 1024 * 1024;

function canServeInline(meta: { mimeType?: string; size?: string }): boolean {
  const size = Number(meta.size);
  if (!meta.mimeType || !Number.isFinite(size)) return false;
  if (meta.mimeType === 'application/pdf') return size <= 15 * MB;
  return meta.mimeType.startsWith('text/') && size <= 2 * MB;
}

async function serveFile(request: NextRequest, fileId: string): Promise<NextResponse> {
  try {

    const inline = request.nextUrl.searchParams.get('inline') === 'true';
    const accessToken = await getGoogleAccessToken();

    // 1. Fetch metadata for filename, mimeType, webViewLink, webContentLink, thumbnailLink
    const metaUrl = `https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType,size,webViewLink,webContentLink,thumbnailLink&supportsAllDrives=true`;
    const metaFetch = await fetch(metaUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const meta = metaFetch.ok ? await metaFetch.json() : {};

    // Los datos de la plataforma (teléfonos, pagos, copias…) solo con el estudio abierto
    if (isSystemFile(meta.name, meta.mimeType) && !(await hasStudioAccess())) {
      return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }

    // For Google Docs/Sheets/Slides inline view, redirect to Google viewer
    if (inline && meta.mimeType?.startsWith('application/vnd.google-apps.') && meta.webViewLink) {
      return NextResponse.redirect(meta.webViewLink, { status: 307 });
    }

    // For images with inline view, redirect directly to Google's high-speed global thumbnail CDN
    if (inline && meta.mimeType?.startsWith('image/')) {
      const imgUrl = `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`;
      const res = NextResponse.redirect(imgUrl, { status: 307 });
      res.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      return res;
    }

    // 2. For file downloads (!inline): Redirect directly to Google Drive download link.
    // This saves 100% of Fast Origin Transfer on Vercel (0 bytes transferred through Serverless Functions).
    if (!inline) {
      if (meta.mimeType?.startsWith('application/vnd.google-apps.')) {
        if (meta.mimeType.includes('document')) {
          return NextResponse.redirect(`https://docs.google.com/document/d/${fileId}/export?format=docx`, { status: 307 });
        } else if (meta.mimeType.includes('spreadsheet')) {
          return NextResponse.redirect(`https://docs.google.com/spreadsheets/d/${fileId}/export?format=xlsx`, { status: 307 });
        } else if (meta.mimeType.includes('presentation')) {
          return NextResponse.redirect(`https://docs.google.com/presentation/d/${fileId}/export?format=pptx`, { status: 307 });
        } else if (meta.webViewLink) {
          return NextResponse.redirect(meta.webViewLink, { status: 307 });
        }
      }

      try {
        const drive = getDriveService();
        await drive.permissions.create({
          fileId,
          requestBody: { role: 'reader', type: 'anyone' },
          supportsAllDrives: true,
        });
      } catch (e) {
        // Safe to continue if permission already exists
      }

      // Direct download: redirect to Google's CDN, 0 bytes of Fast Origin Transfer
      const directUrl = `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
      const res = NextResponse.redirect(directUrl, { status: 307 });
      res.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      res.headers.set('Access-Control-Allow-Origin', '*');
      return res;
    }

    // 3. Only small documents the browser shows by itself go through the function. Everything else
    // (videos above all: one 2.4 GB file cost 3 GB of the 10 GB monthly allowance in a day)
    // opens in Drive's own player, which costs nothing.
    if (!canServeInline(meta)) {
      return NextResponse.redirect(`https://drive.google.com/file/d/${fileId}/preview`, { status: 307 });
    }

    const blocked = await originGuard('files');
    if (blocked) return blocked;
    // 4. Stream the document with Range support
    const range = boundedRange(request.headers.get('range'), 16 * 1024 * 1024);
    const fetchHeaders: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
    };
    if (range) {
      fetchHeaders['Range'] = range;
    }

    const gDriveRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`,
      { headers: fetchHeaders }
    );

    if (!gDriveRes.ok) {
      console.error(`Google Drive API error for file ${fileId}: ${gDriveRes.status} ${gDriveRes.statusText}`);
      return new NextResponse(`Google Drive API error: ${gDriveRes.statusText}`, {
        status: gDriveRes.status,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    const responseHeaders = new Headers();
    const contentType = meta.mimeType || gDriveRes.headers.get('content-type') || 'application/octet-stream';
    const contentRange = gDriveRes.headers.get('content-range');
    const contentLength = gDriveRes.headers.get('content-length') || meta.size;

    responseHeaders.set('Content-Type', contentType);
    responseHeaders.set('Accept-Ranges', 'bytes');
    if (contentRange) responseHeaders.set('Content-Range', contentRange);
    if (contentLength) responseHeaders.set('Content-Length', contentLength);

    const safeName = meta.name ? encodeURIComponent(meta.name) : 'archivo';
    responseHeaders.set('Content-Disposition', `inline; filename*=UTF-8''${safeName}`);
    responseHeaders.set('Cache-Control', 'public, max-age=86400');
    responseHeaders.set('Access-Control-Allow-Origin', '*');

    return new NextResponse(meterStream(gDriveRes.body), {
      status: gDriveRes.status,
      headers: responseHeaders,
    });
  } catch (error: any) {
    console.error('API /api/files/[fileId] GET error:', error);
    return new NextResponse(error?.message || 'Error fetching file', { status: 500 });
  }
}


