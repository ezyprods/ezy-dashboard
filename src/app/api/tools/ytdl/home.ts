import { getDriveService } from '@/lib/drive';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';
import { SongError, WaitingError, permanentReason } from './errors';

/**
 * El PC del estudio baja los vídeos de YouTube (scripts/home-downloader.mjs), porque YouTube
 * rechaza a los servidores como el de Vercel. Se hablan por Drive, carpeta 00_SISTEMA/descargas-casa:
 *  - `latido`: el PC lo actualiza cada 30 s; `limitado` dice hasta cuándo ha pedido YouTube esperar.
 *  - `job-<videoId>`: pedido pendiente (o con error).
 *  - `<videoId>.mp3`: audio ya bajado; se borra al día siguiente.
 * Se usan `properties` (no appProperties) para que valgan entre clientes OAuth distintos.
 */

const ONLINE_MS = 80_000;
const POLL_MS = 2000;
/** Otra carpeta para probar sin tocar la cola de verdad. */
const QUEUE_NAME = process.env.EZY_COLA || 'descargas-casa';

const shared = { supportsAllDrives: true };
const FIELDS = 'files(id, name, properties, createdTime)';

export interface HomeFile {
  id: string;
  /** Duración que dice YouTube. */
  expectedSeconds: number | null;
  /** Duración comprobada por el PC descodificando el archivo entero. */
  verifiedSeconds: number | null;
}

let folderId: string | null = null;

async function list(q: string) {
  const res = await getDriveService().files.list({ q: `${q} and trashed = false`, fields: FIELDS, orderBy: 'createdTime desc', pageSize: 20, includeItemsFromAllDrives: true, ...shared });
  return res.data.files || [];
}

/** La carpeta la crea el programa del PC. `create`: hacerla si falta, porque ahí se dejan también las entregas. */
export async function queueFolder(create = false): Promise<string | null> {
  if (folderId) return folderId;
  const [system] = await list(`'${DRIVE_ROOT_FOLDER_ID}' in parents and name = '00_SISTEMA'`);
  const [folder] = system ? await list(`'${system.id}' in parents and name = '${QUEUE_NAME}'`) : [];
  if (!folder && system && create) {
    const made = await getDriveService().files.create({ requestBody: { name: QUEUE_NAME, mimeType: 'application/vnd.google-apps.folder', parents: [system.id!] }, fields: 'id', ...shared });
    folderId = made.data.id || null;
  } else folderId = folder?.id || null;
  return folderId;
}

export interface HomeStatus {
  online: boolean;
  /** Último latido (ms), o null si nunca ha habido. */
  lastSeen: number | null;
  /** Si YouTube ha pedido calma, hasta cuándo (ms). */
  limitedUntil: number | null;
}

export async function homeStatus(): Promise<HomeStatus> {
  try {
    const folder = await queueFolder();
    const [beat] = folder ? await list(`'${folder}' in parents and name = 'latido'`) : [];
    const lastSeen = Number(beat?.properties?.at) || null;
    const limited = Number(beat?.properties?.limitado) || 0;
    return { online: !!lastSeen && Date.now() - lastSeen < ONLINE_MS, lastSeen, limitedUntil: limited > Date.now() ? limited : null };
  } catch (e) {
    console.warn('[ytdl/home] no se pudo leer el latido:', (e as Error)?.message || e);
    return { online: false, lastSeen: null, limitedUntil: null };
  }
}

export const isHomeOnline = async () => (await homeStatus()).online;

/** Todo lo que hay en la cola sobre un vídeo. */
async function look(videoId: string) {
  if (!/^[\w-]{11}$/.test(videoId)) throw new SongError('Este enlace de YouTube no es válido.');
  const folder = await queueFolder();
  if (!folder) return { folder: null, ready: null, job: null };
  const files = await list(`'${folder}' in parents and properties has { key='videoId' and value='${videoId}' }`);
  const audio = files.find((f) => f.properties?.kind === 'audio');
  const ready: HomeFile | null = audio
    ? { id: audio.id!, expectedSeconds: Number(audio.properties?.duration) || null, verifiedSeconds: Number(audio.properties?.verificado) || null }
    : null;
  return { folder, ready, job: files.find((f) => f.properties?.kind === 'job') || null };
}

export const findReady = async (videoId: string) => (await look(videoId)).ready;

/** Deja el vídeo pedido (una sola vez): si el PC está apagado, lo bajará al encenderse. */
export async function enqueue(videoId: string): Promise<void> {
  const { folder, ready, job } = await look(videoId);
  if (!folder || ready || (job && job.properties?.state !== 'error')) return;
  const drive = getDriveService();
  if (job) await drive.files.delete({ fileId: job.id!, ...shared }).catch(() => {});
  await drive.files.create({
    requestBody: { name: `job-${videoId}`, parents: [folder], properties: { kind: 'job', videoId, state: 'pending' } },
    fields: 'id',
    ...shared,
  });
}

/** Pide el vídeo al PC y espera el audio. Si no llega a tiempo sigue pedido (WaitingError). */
export async function downloadViaHome(videoId: string, maxMs: number, onTick?: (elapsedMs: number) => void): Promise<HomeFile> {
  await enqueue(videoId);
  const started = Date.now();
  for (let turn = 1; Date.now() - started < maxMs; turn++) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    onTick?.(Date.now() - started);
    // Si lo apagan a mitad, no hacer esperar a nadie de más
    if (turn % 8 === 0 && !(await isHomeOnline())) break;
    const { ready, job } = await look(videoId);
    if (ready) return ready;
    if (job?.properties?.nota === 'limitado') throw new WaitingError('limite', videoId);
    if (job?.properties?.state === 'error') {
      const raw = job.properties.error || 'El PC del estudio no pudo bajarla';
      const permanent = permanentReason(raw);
      throw permanent ? new SongError(permanent) : new Error(raw);
    }
  }
  throw new WaitingError((await homeStatus()).online ? 'trabajando' : 'pc-apagado', videoId);
}

export async function readHomeAudio(fileId: string): Promise<Buffer> {
  const res = await getDriveService().files.get({ fileId, alt: 'media', ...shared }, { responseType: 'arraybuffer' });
  return Buffer.from(res.data as ArrayBuffer);
}
