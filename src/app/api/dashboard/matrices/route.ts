import { NextResponse } from 'next/server';
import { DRIVE_ROOT_FOLDER_ID, isSystemOrSpecialFolder } from '@/lib/constants';
import { listFolders } from '@/lib/drive';
import { matrixProgress } from '@/lib/matrixStats';
import { requireStudio } from '@/lib/routeAuth';
import { findJsonFiles, mapLimit, readJsonRef } from '@/lib/studioIndex';

export const dynamic = 'force-dynamic';

/** Todas las matrices del estudio: `matrices` con trabajo por hacer y `completedMatrices` terminadas. */
export async function GET() {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const [folders, refs] = await Promise.all([listFolders(DRIVE_ROOT_FOLDER_ID), findJsonFiles('matrices.json')]);
    const artists = folders.filter(f => !isSystemOrSpecialFolder(f.name) && refs.has(f.id));
    const all = (await mapLimit(artists, 10, async artist => {
      const data = await readJsonRef<{ matrices?: Record<string, unknown>[] }>(refs.get(artist.id)!);
      return (Array.isArray(data?.matrices) ? data.matrices : []).map(m => ({ ...m, artistId: artist.id, artistName: artist.name }));
    })).flat();

    return NextResponse.json({
      matrices: all.filter(m => !matrixProgress(m).completed),
      completedMatrices: all.filter(m => matrixProgress(m).completed),
    });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to fetch global matrices', details: (error as Error).message }, { status: 500 });
  }
}
