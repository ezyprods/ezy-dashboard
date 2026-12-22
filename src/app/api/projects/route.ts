export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { listFolders, createFolder, saveJsonFile } from '@/lib/drive';
import { PROJECT_FOLDER_STRUCTURE } from '@/lib/constants';
import { defaultProjectConfig } from '@/lib/defaults';
import { findJsonFiles, isProjectFolderName, mapLimit, readJsonRef } from '@/lib/studioIndex';
import type { Project, CreateProjectInput } from '@/types';

import { requireStudio } from '@/lib/routeAuth';
// Obtener todos los proyectos de un artista
export async function GET(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const { searchParams } = new URL(request.url);
    const artistId = searchParams.get('artistId');

    if (!artistId) {
      return NextResponse.json({ error: 'artistId is required' }, { status: 400 });
    }

    // La carpeta manda (título incluido); la ficha añade tipo, estado, fechas…
    const [folders, refs] = await Promise.all([listFolders(artistId), findJsonFiles('project_config.json')]);
    const validProjects = await mapLimit(folders.filter(f => isProjectFolderName(f.name)), 12, async (folder): Promise<Project> => {
      const ref = refs.get(folder.id!);
      const config = ref ? await readJsonRef<Project>(ref) : null;
      return {
        ...(config || defaultProjectConfig(folder.id!, artistId, folder.name, folder.createdTime)),
        id: folder.id!,
        artistId,
        title: folder.name || config?.title || 'Proyecto sin título',
        driveFolderId: folder.id!,
        driveUrl: folder.webViewLink,
      };
    });

    return NextResponse.json({ projects: validProjects });
  } catch (error: any) {
    console.error('API /projects GET error:', error);
    return NextResponse.json({ error: 'Failed to fetch projects', details: error.message }, { status: 500 });
  }
}

// Crear un nuevo proyecto
export async function POST(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const body: CreateProjectInput = await request.json();
    
    body.title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!body.artistId || !body.title || !body.type) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // Nombre de la carpeta: solo el título que introdujo el usuario
    const folderName = body.title;
    
    // 1. Crear carpeta del proyecto
    const projectFolderId = await createFolder(folderName, body.artistId);

    // 2. Crear subcarpetas (Sessions, Bounces, etc.)
    for (const subfolder of PROJECT_FOLDER_STRUCTURE) {
      await createFolder(subfolder, projectFolderId);
    }

    // 3. Crear JSON
    const now = new Date().toISOString();
    const newProject: Project = {
      id: projectFolderId,
      artistId: body.artistId,
      title: body.title,
      type: body.type,
      status: 'active',
      songs: [],
      createdAt: now,
      updatedAt: now,
      driveFolderId: projectFolderId,
      releaseDate: body.releaseDate,
      deliveryDate: body.deliveryDate,
    };

    await saveJsonFile('project_config.json', newProject, projectFolderId);

    return NextResponse.json({ project: newProject }, { status: 201 });
  } catch (error: any) {
    console.error('API /projects POST error:', error);
    return NextResponse.json({ error: 'Failed to create project', details: error.message }, { status: 500 });
  }
}

