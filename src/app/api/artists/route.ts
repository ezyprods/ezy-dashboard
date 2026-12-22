export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { findAndReadJsonFile, createFolder, saveJsonFile } from '@/lib/drive';
import { findJsonFiles, listAllFolders, mapLimit, projectsByArtist, readJsonRef } from '@/lib/studioIndex';
import { defaultArtistConfig } from '@/lib/defaults';
import { DRIVE_ROOT_FOLDER_ID, ARTIST_FOLDER_STRUCTURE, isSystemOrSpecialFolder } from '@/lib/constants';
import type { Artist, ArtistConfig, CreateArtistInput } from '@/types';

import { requireStudio } from '@/lib/routeAuth';
export async function GET() {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const [folders, dbRefs, configRefs] = await Promise.all([
      listAllFolders(),
      findJsonFiles('ezy_artists_db.json'),
      findJsonFiles('artist_config.json'),
    ]);
    const dbRef = dbRefs.get(DRIVE_ROOT_FOLDER_ID);
    const db = (dbRef && await readJsonRef<ArtistConfig[]>(dbRef)) || [];
    const known = new Map(db.map(a => [a.id, a]));
    const artistFolders = [...folders.values()]
      .filter(f => f.parent === DRIVE_ROOT_FOLDER_ID && !isSystemOrSpecialFolder(f.name))
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    const projects = projectsByArtist(folders);

    // Los que no están en el índice global se leen de su propia ficha (si la tienen)
    const artists = await mapLimit(artistFolders, 10, async (folder): Promise<Artist> => {
      const ref = configRefs.get(folder.id);
      const config = known.get(folder.id) || (ref ? await readJsonRef<ArtistConfig>(ref) : null);
      const { pulseStats: _old, ...rest } = config || defaultArtistConfig(folder.id, folder.name, folder.createdTime);
      const own = projects.get(folder.id) || [];
      return {
        ...rest,
        id: folder.id,
        // Manda el nombre de la carpeta: puede haberse cambiado en Drive
        name: folder.name || rest.name,
        driveFolderId: folder.id,
        projectCount: own.length,
        activeProject: own[0]?.name,
      };
    });

    return NextResponse.json({ artists });
  } catch (error: any) {
    if (error.message?.includes('invalid_grant') || error.message?.includes('credentials')) {
      return NextResponse.json({ artists: [], needsAuth: true, error: 'Token de Google expirado o inválido. Debes reconectar.' });
    }
    console.error('API /artists GET error:', error);
    return NextResponse.json({ error: 'Failed to fetch artists', details: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const body: CreateArtistInput = await request.json();
    
    body.name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!body.name) {
      return NextResponse.json({ error: 'Artist name is required' }, { status: 400 });
    }

    // 1. Crear la carpeta principal del artista en Drive
    const artistFolderId = await createFolder(body.name, DRIVE_ROOT_FOLDER_ID);

    // 2. Crear las subcarpetas predefinidas (ej: Images)
    for (const subfolder of ARTIST_FOLDER_STRUCTURE) {
      await createFolder(subfolder, artistFolderId);
    }

    // 3. Crear el JSON de configuración local
    const now = new Date().toISOString();
    const newConfig: ArtistConfig = {
      id: artistFolderId, 
      name: body.name,
      genre: body.genre || [],
      email: body.email,
      phone: body.phone,
      instagram: body.instagram,
      tags: body.tags || [],
      services: body.services || [],
      notes: body.notes,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    await saveJsonFile('artist_config.json', newConfig, artistFolderId);

    // 4. Actualizar la base de datos global de artistas
    const artistsDb = (await findAndReadJsonFile<ArtistConfig[]>('ezy_artists_db.json', DRIVE_ROOT_FOLDER_ID)) || [];
    artistsDb.push(newConfig);
    await saveJsonFile('ezy_artists_db.json', artistsDb, DRIVE_ROOT_FOLDER_ID);

    // 5. Devolver el artista creado
    const artist: Artist = {
      ...newConfig,
      driveFolderId: artistFolderId,
    };

    return NextResponse.json(artist, { status: 201 });
  } catch (error: any) {
    console.error('API /artists POST error:', error);
    return NextResponse.json(
      { error: 'Failed to create artist', details: error.message },
      { status: 500 }
    );
  }
}

