import { getDriveService, readJsonFile } from '@/lib/drive';
import { DRIVE_ROOT_FOLDER_ID, isSystemOrSpecialFolder } from '@/lib/constants';

/**
 * Vista de conjunto del estudio con muy pocas peticiones a Drive.
 *
 * Antes cada pantalla buscaba un JSON carpeta por carpeta (59 artistas = más de 100 peticiones).
 * Aquí se pide de una vez «todos los archivos con este nombre» o «todas las carpetas» y se cruza
 * en memoria. Solo lee: nunca crea ni modifica nada.
 */

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHARED = { includeItemsFromAllDrives: true, supportsAllDrives: true };

/** Ejecuta `fn` sobre `items` con un máximo de `limit` a la vez. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

export interface JsonRef { id: string; parent: string; modifiedTime: string }

/** Archivos con ese nombre en todo el Drive, el más reciente de cada carpeta. */
export async function findJsonFiles(name: string): Promise<Map<string, JsonRef>> {
  const drive = getDriveService();
  const byParent = new Map<string, JsonRef>();
  let pageToken: string | undefined;
  do {
    const { data }: { data: { files?: { id?: string | null; parents?: string[] | null; modifiedTime?: string | null }[]; nextPageToken?: string | null } } = await drive.files.list({
      q: `name='${name}' and trashed=false`,
      fields: 'nextPageToken, files(id, parents, modifiedTime)',
      orderBy: 'modifiedTime desc',
      pageSize: 1000,
      pageToken,
      ...SHARED,
    });
    for (const f of data.files || []) {
      const parent = f.parents?.[0];
      if (f.id && parent && !byParent.has(parent)) byParent.set(parent, { id: f.id, parent, modifiedTime: f.modifiedTime || '' });
    }
    pageToken = data.nextPageToken || undefined;
  } while (pageToken);
  return byParent;
}

// Contenido ya leído: la clave lleva la fecha de modificación, así que un archivo que cambia se
// vuelve a leer y uno que no cambia no gasta otra petición mientras la función siga viva.
const contentCache = new Map<string, unknown>();

export async function readJsonRef<T>(ref: JsonRef): Promise<T | null> {
  const key = `${ref.id}@${ref.modifiedTime}`;
  if (contentCache.has(key)) return structuredClone(contentCache.get(key)) as T;
  try {
    const data = await readJsonFile<T>(ref.id);
    if (contentCache.size > 1000) contentCache.clear();
    contentCache.set(key, data);
    return structuredClone(data);
  } catch (err) {
    console.warn(`[studioIndex] no se pudo leer ${ref.id}:`, (err as Error)?.message);
    return null;
  }
}

export interface FolderInfo { id: string; name: string; parent?: string; modifiedTime?: string; createdTime?: string }

let folderCache: { at: number; folders: Map<string, FolderInfo> } | null = null;
let folderRequest: Promise<Map<string, FolderInfo>> | null = null;
const FOLDER_TTL_MS = 30_000;

/** Todas las carpetas del Drive con su carpeta madre (1–2 peticiones, compartidas 30 s; `fresh` las vuelve a pedir). */
export async function listAllFolders(fresh = false): Promise<Map<string, FolderInfo>> {
  if (!fresh && folderCache && Date.now() - folderCache.at < FOLDER_TTL_MS) return folderCache.folders;
  if (!fresh && folderRequest) return folderRequest;
  folderRequest = (async () => {
    const drive = getDriveService();
    const folders = new Map<string, FolderInfo>();
    let pageToken: string | undefined;
    for (let page = 0; page < 20; page++) {
      const { data }: { data: { files?: { id?: string | null; name?: string | null; parents?: string[] | null; modifiedTime?: string | null; createdTime?: string | null }[]; nextPageToken?: string | null } } = await drive.files.list({
        q: `mimeType='${FOLDER_MIME}' and trashed=false`,
        fields: 'nextPageToken, files(id, name, parents, modifiedTime, createdTime)',
        pageSize: 1000,
        pageToken,
        ...SHARED,
      });
      for (const f of data.files || []) {
        if (f.id) folders.set(f.id, { id: f.id, name: f.name || '', parent: f.parents?.[0], modifiedTime: f.modifiedTime || undefined, createdTime: f.createdTime || undefined });
      }
      pageToken = data.nextPageToken || undefined;
      if (!pageToken) break;
    }
    folderCache = { at: Date.now(), folders };
    return folders;
  })().finally(() => { folderRequest = null; });
  return folderRequest;
}

/** Carpeta de artista (hija directa de la raíz del estudio) que contiene esta carpeta, si la hay. */
export function artistOf(folderId: string | undefined, folders: Map<string, FolderInfo>): FolderInfo | null {
  let current = folderId;
  for (let depth = 0; current && depth < 30; depth++) {
    const info = folders.get(current);
    if (!info) return null;
    if (info.parent === DRIVE_ROOT_FOLDER_ID) return isSystemOrSpecialFolder(info.name) ? null : info;
    current = info.parent;
  }
  return null;
}

// Carpetas del artista que no son proyectos (mismo criterio que la lista de proyectos)
const NOT_PROJECTS = new Set([
  'images', 'releases', 'bounces', 'documents', 'contracts', 'stems',
  '01_legal_y_contratos', '02_diseño_y_media', '03_lanzamientos_y_proyectos', '02_bounces_y_grabaciones',
]);
export const isProjectFolderName = (name: string | null | undefined) =>
  !isSystemOrSpecialFolder(name) && !NOT_PROJECTS.has((name || '').trim().toLowerCase());

/** Proyectos (carpetas) de cada artista, el tocado más recientemente primero. */
export function projectsByArtist(folders: Map<string, FolderInfo>): Map<string, FolderInfo[]> {
  const out = new Map<string, FolderInfo[]>();
  for (const f of folders.values()) {
    if (!f.parent || !isProjectFolderName(f.name)) continue;
    const parent = folders.get(f.parent);
    if (!parent || parent.parent !== DRIVE_ROOT_FOLDER_ID || isSystemOrSpecialFolder(parent.name)) continue;
    const list = out.get(f.parent);
    if (list) list.push(f); else out.set(f.parent, [f]);
  }
  for (const list of out.values()) list.sort((a, b) => (b.modifiedTime || '').localeCompare(a.modifiedTime || ''));
  return out;
}
