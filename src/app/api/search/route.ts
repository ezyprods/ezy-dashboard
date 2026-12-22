import { NextResponse } from 'next/server';
import { escapeDriveQuery, getDriveService } from '@/lib/drive';
import { DRIVE_ROOT_FOLDER_ID, isSystemFile, isSystemOrSpecialFolder, PERSONAL_PROJECTS_ROOT_FOLDER_NAME } from '@/lib/constants';
import { requireStudio } from '@/lib/routeAuth';
import { artistOf, listAllFolders, projectsByArtist, type FolderInfo } from '@/lib/studioIndex';

export const dynamic = 'force-dynamic';

const AUDIO_EXT = /\.(mp3|wav|flac|m4a|ogg|aiff?)$/i;
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Carpeta de primer nivel del estudio en la que está algo (artista o «Proyectos personales»). */
function topFolder(folderId: string | undefined, folders: Map<string, FolderInfo>): FolderInfo | null {
  let current = folderId;
  for (let depth = 0; current && depth < 30; depth++) {
    const info = folders.get(current);
    if (!info) return null;
    if (info.parent === DRIVE_ROOT_FOLDER_ID) return info;
    current = info.parent;
  }
  return null;
}

/** Busca artistas, proyectos y archivos dentro de la carpeta del estudio. */
export async function GET(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  const empty = { artists: [], projects: [], audioFiles: [], otherFiles: [] };
  try {
    const raw = (new URL(request.url).searchParams.get('q') || '').trim();
    if (raw.length < 2) return NextResponse.json(empty);
    const q = normalize(raw);

    const [folders, found] = await Promise.all([
      listAllFolders(),
      getDriveService().files.list({
        q: `name contains '${escapeDriveQuery(raw)}' and trashed=false and mimeType != 'application/vnd.google-apps.folder'`,
        fields: 'files(id, name, mimeType, modifiedTime, webViewLink, parents, appProperties)',
        orderBy: 'modifiedTime desc',
        includeItemsFromAllDrives: true,
        supportsAllDrives: true,
        pageSize: 60,
      }),
    ]);

    const artists = [...folders.values()]
      .filter(f => f.parent === DRIVE_ROOT_FOLDER_ID && !isSystemOrSpecialFolder(f.name) && normalize(f.name).includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'))
      .slice(0, 8)
      .map(f => ({ id: f.id, name: f.name }));

    const projects = [...projectsByArtist(folders).entries()]
      .flatMap(([artistId, list]) => list.filter(p => normalize(p.name).includes(q)).map(p => ({ id: p.id, title: p.name, artistName: folders.get(artistId)?.name || '' })))
      .slice(0, 8);

    const files = (found.data.files || []).flatMap(f => {
      if (isSystemFile(f.name, f.mimeType)) return [];
      const top = topFolder(f.parents?.[0], folders);
      // Fuera del estudio o en carpetas internas (excepto los proyectos personales)
      const personal = top?.name.trim().toLowerCase() === PERSONAL_PROJECTS_ROOT_FOLDER_NAME.toLowerCase();
      if (!top || (isSystemOrSpecialFolder(top.name) && !personal)) return [];
      const artist = artistOf(f.parents?.[0], folders);
      const isAudio = !!f.mimeType?.startsWith('audio/') || AUDIO_EXT.test(f.name || '');
      return [{
        id: f.id!,
        name: f.name!,
        mimeType: f.mimeType!,
        modifiedTime: f.modifiedTime,
        webViewLink: f.webViewLink,
        bpm: f.appProperties?.bpm || null,
        key: f.appProperties?.key || null,
        artistId: artist?.id || null,
        artistName: artist?.name || (personal ? 'Proyectos personales' : ''),
        folderId: f.parents?.[0] || null,
        isAudio,
      }];
    });

    return NextResponse.json({
      artists,
      projects,
      audioFiles: files.filter(f => f.isAudio).slice(0, 8),
      otherFiles: files.filter(f => !f.isAudio).slice(0, 5),
    });
  } catch (error) {
    console.error('Search API error:', error);
    return NextResponse.json({ ...empty, error: (error as Error).message }, { status: 500 });
  }
}
