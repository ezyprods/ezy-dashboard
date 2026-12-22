import { getDriveService } from '@/lib/drive';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';
import { listAllFolders, mapLimit, type FolderInfo } from '@/lib/studioIndex';

/**
 * Copia de seguridad de los datos de la plataforma (fichas, matrices, pagos, portales…).
 *
 * Todo eso vive en archivos JSON repartidos por Drive. Una vez a la semana se juntan en un único
 * archivo dentro de 00_SISTEMA/copias, así que se puede volver atrás si algo se estropea. No sale
 * nada por Vercel (va de Drive a Drive) y ocupa menos de 1 MB. Los audios no se copian.
 */

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHARED = { supportsAllDrives: true };
const LIST = { ...SHARED, includeItemsFromAllDrives: true };
const PREFIX = 'copia-ezy-';
const KEEP = 12;
const EVERY_MS = 6.5 * 86_400_000;

export interface BackupInfo { at: string; files: number }

async function childFolder(parent: string, name: string, create: boolean): Promise<string | null> {
  const drive = getDriveService();
  const found = await drive.files.list({
    q: `'${parent}' in parents and name='${name}' and mimeType='${FOLDER_MIME}' and trashed=false`,
    fields: 'files(id)', orderBy: 'createdTime', pageSize: 1, ...LIST,
  });
  if (found.data.files?.[0]?.id) return found.data.files[0].id;
  if (!create) return null;
  // Sin compartir: dentro hay teléfonos, emails y pagos
  const made = await drive.files.create({ requestBody: { name, mimeType: FOLDER_MIME, parents: [parent] }, fields: 'id', ...SHARED });
  return made.data.id!;
}

async function backupFolder(create: boolean): Promise<string | null> {
  const system = await childFolder(DRIVE_ROOT_FOLDER_ID, '00_SISTEMA', create);
  return system ? childFolder(system, 'copias', create) : null;
}

async function listBackups(folder: string) {
  const res = await getDriveService().files.list({
    q: `'${folder}' in parents and name contains '${PREFIX}' and trashed=false`,
    fields: 'files(id, createdTime, appProperties)', orderBy: 'createdTime desc', pageSize: 100, ...LIST,
  });
  return res.data.files || [];
}

export async function lastBackup(): Promise<BackupInfo | null> {
  const folder = await backupFolder(false);
  const newest = folder ? (await listBackups(folder))[0] : null;
  return newest?.createdTime ? { at: newest.createdTime, files: Number(newest.appProperties?.files || 0) } : null;
}

/** Ruta legible (Artista/Proyecto) o null si está fuera del estudio o es interno del sistema. */
export function dataPath(folderId: string | undefined, folders: Map<string, FolderInfo>): string | null {
  const names: string[] = [];
  let current = folderId;
  for (let depth = 0; current && depth < 30; depth++) {
    if (current === DRIVE_ROOT_FOLDER_ID) return names[0] === '00_SISTEMA' ? null : names.join('/');
    const info = folders.get(current);
    if (!info) return null;
    names.unshift(info.name);
    current = info.parent;
  }
  return null;
}

export async function createBackup(): Promise<BackupInfo> {
  const drive = getDriveService();
  const folders = await listAllFolders();
  const found: { id: string; name: string; parent?: string; modifiedTime?: string | null }[] = [];
  let pageToken: string | undefined;
  do {
    const { data }: { data: { files?: { id?: string | null; name?: string | null; parents?: string[] | null; modifiedTime?: string | null }[]; nextPageToken?: string | null } } = await drive.files.list({
      q: "mimeType='application/json' and trashed=false",
      fields: 'nextPageToken, files(id, name, parents, modifiedTime)', pageSize: 1000, pageToken, ...LIST,
    });
    for (const f of data.files || []) found.push({ id: f.id!, name: f.name || '', parent: f.parents?.[0], modifiedTime: f.modifiedTime });
    pageToken = data.nextPageToken || undefined;
  } while (pageToken);

  // La conexión de Instagram guarda una llave de acceso: se rehace entrando otra vez, no se copia
  const wanted = found
    .map(f => ({ ...f, path: dataPath(f.parent, folders) }))
    .filter(f => f.path !== null && !/^(conexion|pendiente)\.json$/.test(f.name));

  const files = await mapLimit(wanted, 12, async f => {
    const res = await drive.files.get({ fileId: f.id, alt: 'media', ...SHARED }, { responseType: 'text' });
    const raw = res.data as unknown;
    return { path: f.path, name: f.name, id: f.id, folderId: f.parent, modifiedTime: f.modifiedTime, content: typeof raw === 'string' ? raw : JSON.stringify(raw) };
  });
  if (files.length === 0) throw new Error('No se encontró ningún dato que copiar');

  const folder = (await backupFolder(true))!;
  const at = new Date().toISOString();
  const made = await drive.files.create({
    requestBody: { name: `${PREFIX}${at.slice(0, 10)}.json`, mimeType: 'application/json', parents: [folder], appProperties: { files: String(files.length) } },
    media: { mimeType: 'application/json', body: JSON.stringify({ at, files }) },
    fields: 'id, permissions(type)', ...SHARED,
  });
  if (made.data.permissions?.some(p => p.type === 'anyone')) {
    await drive.files.update({ fileId: made.data.id!, requestBody: { trashed: true }, ...SHARED });
    throw new Error('La carpeta 00_SISTEMA/copias está compartida con cualquiera: quita ese acceso en Drive');
  }

  for (const old of (await listBackups(folder)).slice(KEEP)) {
    await drive.files.update({ fileId: old.id!, requestBody: { trashed: true }, ...SHARED });
  }
  return { at, files: files.length };
}

/** La llama la tarea diaria; solo copia si la última tiene casi una semana. */
export async function backupIfDue(): Promise<BackupInfo | null> {
  const last = await lastBackup();
  if (last && Date.now() - Date.parse(last.at) < EVERY_MS) return null;
  return createBackup();
}
