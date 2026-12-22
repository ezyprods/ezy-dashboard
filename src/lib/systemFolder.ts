import { escapeDriveQuery, getDriveService } from '@/lib/drive';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';

/**
 * Carpetas internas dentro de 00_SISTEMA (copias, conexión con Claude, estudio de vídeo…).
 * Al revés que `createFolder`, se crean SIN compartir: dentro hay datos privados.
 */

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHARED = { supportsAllDrives: true };
const cache = new Map<string, string>();

async function child(parent: string, name: string, create: boolean): Promise<string | null> {
  const drive = getDriveService();
  const find = async () => (await drive.files.list({
    // La más antigua: si dos ejecuciones la crean a la vez, todas acaban usando la misma
    q: `'${parent}' in parents and name='${escapeDriveQuery(name)}' and mimeType='${FOLDER_MIME}' and trashed=false`,
    fields: 'files(id)', orderBy: 'createdTime', pageSize: 1, includeItemsFromAllDrives: true, ...SHARED,
  })).data.files?.[0]?.id || null;
  const found = await find();
  if (found || !create) return found;
  const made = await drive.files.create({ requestBody: { name, mimeType: FOLDER_MIME, parents: [parent] }, fields: 'id', ...SHARED });
  return (await find()) || made.data.id!;
}

/** Id de 00_SISTEMA/<a>/<b>…; null si no existe y no se pide crearla. */
export async function systemFolder(path: string[], create: boolean): Promise<string | null> {
  const key = path.join('/');
  const known = cache.get(key);
  if (known) return known;
  let current: string | null = DRIVE_ROOT_FOLDER_ID;
  for (const name of ['00_SISTEMA', ...path]) {
    current = current && await child(current, name, create);
    if (!current) return null;
  }
  cache.set(key, current!);
  return current;
}
