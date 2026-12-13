import { Readable } from 'node:stream';
import { getDriveService } from '@/lib/drive';
import { queueFolder } from './home';

/**
 * Entrega directa desde Drive: el navegador baja la canción de Google y por Vercel
 * solo pasa la dirección (no gasta Fast Origin Transfer).
 *
 * Solo vale como descarga (navegación). Con fetch() el navegador la rechaza, así
 * que para guardar en una carpeta elegida se sigue enviando por el servidor.
 * Los archivos van a 00_SISTEMA/descargas-casa, con enlace público imposible de
 * adivinar, y se borran al día siguiente.
 */

const shared = { supportsAllDrives: true };
const DAY_MS = 86_400_000;

const directUrl = (id: string) => `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;

async function listDeliveries(folder: string, extra: string) {
  const res = await getDriveService().files.list({
    q: `'${folder}' in parents and trashed = false and ${extra}`,
    fields: 'files(id, createdTime)',
    pageSize: 50,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  return res.data.files || [];
}

/** Dirección de una entrega ya publicada con esta clave, si la hay. */
export async function findDelivery(key: string): Promise<string | null> {
  try {
    const folder = await queueFolder();
    if (!folder || !/^[\w-]{4,60}$/.test(key)) return null;
    const [file] = await listDeliveries(folder, `properties has { key='delivery' and value='${key}' }`);
    return file?.id ? directUrl(file.id) : null;
  } catch {
    return null;
  }
}

/** Sube la canción a Drive y devuelve su dirección; null si no se puede (se envía por el servidor). */
export async function publishDelivery(buffer: Buffer, fileName: string, mimeType: string, key?: string | null): Promise<string | null> {
  try {
    const folder = await queueFolder();
    if (!folder) return null;
    const drive = getDriveService();

    // Limpieza por si el PC de casa lleva días apagado
    const before = new Date(Date.now() - DAY_MS).toISOString();
    for (const old of await listDeliveries(folder, `properties has { key='kind' and value='entrega' } and createdTime < '${before}'`)) {
      await drive.files.delete({ fileId: old.id!, ...shared }).catch(() => {});
    }

    const created = await drive.files.create({
      requestBody: {
        name: fileName,
        parents: [folder],
        properties: { kind: 'entrega', ...(key && /^[\w-]{4,60}$/.test(key) ? { delivery: key } : {}) },
      },
      media: { mimeType, body: Readable.from(buffer) },
      fields: 'id',
      ...shared,
    });
    const id = created.data.id!;
    await drive.permissions.create({ fileId: id, requestBody: { role: 'reader', type: 'anyone' }, ...shared });
    return directUrl(id);
  } catch (e) {
    console.warn('[ytdl/deliver] sin entrega directa:', (e as Error)?.message || e);
    return null;
  }
}
