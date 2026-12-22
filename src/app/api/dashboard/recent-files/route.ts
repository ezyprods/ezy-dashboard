import { NextResponse } from 'next/server';
import { getDriveService } from '@/lib/drive';
import { requireStudio } from '@/lib/routeAuth';
import { artistOf, listAllFolders } from '@/lib/studioIndex';

export const dynamic = 'force-dynamic';

const MAX_FILES = 60;

/** Últimos audios subidos a la carpeta de algún artista (los internos de la plataforma no salen). */
export async function GET() {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const drive = getDriveService();
    const folders = await listAllFolders();
    const files: Record<string, unknown>[] = [];
    let pageToken: string | undefined;

    for (let page = 0; page < 5 && files.length < MAX_FILES; page++) {
      const { data }: { data: { files?: { id?: string | null; name?: string | null; mimeType?: string | null; size?: string | null; createdTime?: string | null; modifiedTime?: string | null; webViewLink?: string | null; parents?: string[] | null; appProperties?: Record<string, string> | null }[]; nextPageToken?: string | null } } = await drive.files.list({
        q: "mimeType contains 'audio/' and trashed=false",
        fields: 'nextPageToken, files(id, name, mimeType, size, createdTime, modifiedTime, webViewLink, parents, appProperties)',
        orderBy: 'createdTime desc',
        pageSize: 200,
        pageToken,
        includeItemsFromAllDrives: true,
        supportsAllDrives: true,
      });
      for (const file of data.files || []) {
        const expiresAt = Number(file.appProperties?.expiresAt || 0) || undefined;
        if (expiresAt && expiresAt < Date.now()) continue;
        const artist = artistOf(file.parents?.[0], folders);
        if (!artist) continue;
        files.push({
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          size: Number(file.size || 0),
          createdTime: file.createdTime,
          modifiedTime: file.modifiedTime,
          webViewLink: file.webViewLink,
          parents: file.parents || [],
          expiresAt,
          bpm: file.appProperties?.bpm || undefined,
          key: file.appProperties?.key || undefined,
          artistId: artist.id,
          artistName: artist.name,
        });
        if (files.length >= MAX_FILES) break;
      }
      pageToken = data.nextPageToken || undefined;
      if (!pageToken) break;
    }
    return NextResponse.json({ files });
  } catch (error) {
    const message = (error as Error).message || '';
    if (message.includes('invalid_grant') || message.includes('credentials')) {
      return NextResponse.json({ files: [], needsAuth: true, error: 'Auth required' });
    }
    console.error('API /dashboard/recent-files GET error:', error);
    return NextResponse.json({ error: 'Failed to fetch recent files', details: message }, { status: 500 });
  }
}
