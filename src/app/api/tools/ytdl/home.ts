import { getDriveService } from '@/lib/drive';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';

/**
 * "Descargas en casa": YouTube bloquea al servidor (IP de centro de datos), así que un
 * programa en el PC del estudio (scripts/home-downloader.mjs) baja el audio con la
 * conexión de casa. Se comunican a través de Drive, carpeta 00_SISTEMA/descargas-casa:
 *  - `latido`: el PC lo actualiza cada 30 s mientras está encendido.
 *  - `job-<videoId>`: pedido pendiente (o con error).
 *  - `<videoId>.mp3`: audio ya bajado; el PC lo borra al día siguiente.
 * Se usan `properties` (no appProperties) para que valgan entre clientes OAuth distintos.
 */

const ONLINE_MS = 100_000;
const WAIT_MS = 120_000;
const POLL_MS = 2500;

const shared = { supportsAllDrives: true };
const listShared = { supportsAllDrives: true, includeItemsFromAllDrives: true };

let folderId: string | null = null;

async function findChild(parent: string, name: string) {
  const res = await getDriveService().files.list({
    q: `'${parent}' in parents and name = '${name}' and trashed = false`,
    fields: 'files(id, properties)',
    orderBy: 'createdTime desc',
    pageSize: 1,
    ...listShared,
  });
  return res.data.files?.[0] || null;
}

/** La carpeta la crea el programa del PC; si no existe, nunca se ha instalado. */
export async function queueFolder(): Promise<string | null> {
  if (folderId) return folderId;
  const system = await findChild(DRIVE_ROOT_FOLDER_ID, '00_SISTEMA');
  const folder = system?.id ? await findChild(system.id, 'descargas-casa') : null;
  folderId = folder?.id || null;
  return folderId;
}

export async function isHomeOnline(): Promise<boolean> {
  try {
    const folder = await queueFolder();
    if (!folder) return false;
    const beat = await findChild(folder, 'latido');
    return Date.now() - Number(beat?.properties?.at || 0) < ONLINE_MS;
  } catch (e) {
    console.warn('[ytdl/home] no se pudo leer el latido:', (e as Error)?.message || e);
    return false;
  }
}

async function readAudio(fileId: string): Promise<Buffer> {
  const res = await getDriveService().files.get({ fileId, alt: 'media', ...shared }, { responseType: 'arraybuffer' });
  return Buffer.from(res.data as ArrayBuffer);
}

/** Pide un vídeo al PC de casa y espera el MP3. */
export async function downloadViaHome(videoId: string): Promise<{ buffer: Buffer; expectedSeconds: number | null }> {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) throw new Error('Id de vídeo no válido');
  const folder = await queueFolder();
  if (!folder) throw new Error('El programa del PC de casa no está instalado');
  const drive = getDriveService();
  const audioName = `${videoId}.mp3`;
  const jobName = `job-${videoId}`;

  const deliver = async (file: { id?: string | null; properties?: Record<string, string> | null }) => ({
    buffer: await readAudio(file.id!),
    expectedSeconds: Number(file.properties?.duration) || null,
  });

  const ready = await findChild(folder, audioName);
  if (ready) return deliver(ready);

  const previous = await findChild(folder, jobName);
  if (previous?.properties?.state === 'error') await drive.files.delete({ fileId: previous.id!, ...shared }).catch(() => {});
  if (!previous || previous.properties?.state === 'error') {
    await drive.files.create({
      requestBody: { name: jobName, parents: [folder], properties: { kind: 'job', videoId, state: 'pending' } },
      fields: 'id',
      ...shared,
    });
  }

  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const done = await findChild(folder, audioName);
    if (done) return deliver(done);
    const job = await findChild(folder, jobName);
    if (job?.properties?.state === 'error') throw new Error(job.properties.error || 'El PC de casa no pudo descargarlo');
  }
  throw new Error('El PC de casa no respondió a tiempo');
}
