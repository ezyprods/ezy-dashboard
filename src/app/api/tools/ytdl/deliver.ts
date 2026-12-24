import { Readable } from 'node:stream';
import { getDriveService } from '@/lib/drive';
import { queueFolder } from './home';

/**
 * Entrega desde Drive: el navegador baja la canción de Google y por Vercel solo pasa la
 * dirección, así que no gasta Fast Origin Transfer.
 *
 * Solo vale como descarga (navegación): con fetch() el navegador la rechaza, y por eso guardar en
 * una carpeta elegida pasa por /file. Los archivos van a la cola del PC del estudio, con enlace
 * público imposible de adivinar, y se borran al día siguiente.
 */

const shared = { supportsAllDrives: true };
const DAY_MS = 86_400_000;

export interface Delivery {
  fileId: string;
  url: string;
}

export const safeName = (title: string) => title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || 'audio';

async function folderOrFail(): Promise<string> {
  const folder = await queueFolder();
  if (!folder) throw new Error('Falta la carpeta de descargas en Drive');
  return folder;
}

async function share(fileId: string): Promise<Delivery> {
  await getDriveService().permissions.create({ fileId, requestBody: { role: 'reader', type: 'anyone' }, ...shared });
  return { fileId, url: `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t` };
}

/** Sube la canción a Drive y devuelve su dirección. */
export async function publishDelivery(buffer: Buffer, fileName: string, mimeType: string): Promise<Delivery> {
  const parents = [await folderOrFail()];
  for (let attempt = 0; ; attempt++) {
    try {
      const created = await getDriveService().files.create({
        requestBody: { name: fileName, parents, properties: { kind: 'entrega' } },
        media: { mimeType, body: Readable.from(buffer) },
        fields: 'id',
        ...shared,
      });
      return await share(created.data.id!);
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}

/** Lo mismo con un audio que ya está en Drive: se copia allí, sin pasar por el servidor. */
export async function publishCopy(sourceId: string, fileName: string): Promise<Delivery> {
  const parents = [await folderOrFail()];
  const copy = await getDriveService().files.copy({
    fileId: sourceId,
    requestBody: { name: fileName, parents, properties: { kind: 'entrega', videoId: null as unknown as string } },
    fields: 'id',
    ...shared,
  });
  return share(copy.data.id!);
}

/** Archivo de una entrega para enviarlo por el servidor; null si no lo es o ya se ha borrado. */
export async function readDelivery(fileId: string): Promise<{ stream: Readable; name: string; mimeType: string; size: number } | null> {
  if (!/^[\w-]{10,80}$/.test(fileId)) return null;
  const drive = getDriveService();
  try {
    const { data } = await drive.files.get({ fileId, fields: 'name, mimeType, size, parents, properties, trashed', ...shared });
    if (data.trashed || data.properties?.kind !== 'entrega' || !data.parents?.includes(await folderOrFail())) return null;
    const res = await drive.files.get({ fileId, alt: 'media', ...shared }, { responseType: 'stream' });
    return { stream: res.data as unknown as Readable, name: data.name!, mimeType: data.mimeType || 'audio/mpeg', size: Number(data.size) || 0 };
  } catch (e) {
    if ((e as { code?: number }).code === 404) return null;
    throw e;
  }
}

/** Borra lo entregado hace más de un día (también lo hace el PC; esto cubre si lleva días apagado). */
export async function cleanDeliveries(): Promise<number> {
  const folder = await queueFolder();
  if (!folder) return 0;
  const drive = getDriveService();
  const before = new Date(Date.now() - DAY_MS).toISOString();
  const res = await drive.files.list({
    q: `'${folder}' in parents and trashed = false and properties has { key='kind' and value='entrega' } and createdTime < '${before}'`,
    fields: 'files(id)', pageSize: 500, includeItemsFromAllDrives: true, ...shared,
  });
  for (const f of res.data.files || []) await drive.files.delete({ fileId: f.id!, ...shared }).catch(() => {});
  return res.data.files?.length || 0;
}
