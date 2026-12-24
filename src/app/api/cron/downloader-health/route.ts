import { NextResponse } from 'next/server';
import { getDriveService } from '@/lib/drive';
import { getCalendarService } from '@/lib/calendarAuth';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';
import { isCronAuthorized } from '@/lib/instagram/secrets';
import { cleanDeliveries } from '../../tools/ytdl/deliver';
import { WaitingError } from '../../tools/ytdl/errors';
import { homeStatus } from '../../tools/ytdl/home';
import { downloadVideo, getSong } from '../../tools/ytdl/reliable';
import { getSpotifyTrack } from '../../tools/ytdl/spotify_playlist';
import { findSongOnYouTube } from '../../tools/ytdl/youtube';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Comprobación diaria del descargador (cron de Vercel): baja de verdad una canción de SoundCloud y
 * una de YouTube, y busca una de Spotify, por el mismo camino que usan el estudio y los portales.
 *
 * Solo avisa cuando deja de funcionar: crea un evento en el Google Calendar del estudio (alerta en
 * el móvil y email de Google) con el motivo y qué hacer. Mientras siga roto no repite el aviso;
 * cuando vuelve a ir, se rearma. Que el PC esté apagado a esa hora es normal; varios días, no.
 *
 * No gasta Fast Origin Transfer: el audio de prueba nunca sale de la función.
 * Estado en Drive: 00_SISTEMA/estado-descargador.json.
 */

// Canciones normales, una distinta cada día. No usar éxitos mundiales (dQw4w9WgXcQ…): YouTube los
// deja bajar aunque bloquee el resto, y la comprobación decía que todo iba bien estando roto.
const TEST_VIDEOS = ['4m2536t8BWM', 'ydYrkD4Yrdo', 'milTeheabu0'];
const TEST_SOUNDCLOUD = 'https://soundcloud.com/forss/flickermood';
const TEST_SPOTIFY = 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT';
const MAX_DAYS_OFF = 4;
const STATE_FILE = 'estado-descargador.json';
const FOLDER_NAME = '00_SISTEMA';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const TIME_ZONE = 'Europe/Madrid';

interface HealthState {
  ok: boolean;
  checkedAt: string;
  failingSince?: string;
  lastError?: string;
  /** YouTube estaba limitando en la última comprobación: un día suelto no es una avería. */
  limited?: boolean;
}

async function stateFileId(): Promise<string> {
  const drive = getDriveService();
  const find = async (q: string) =>
    (await drive.files.list({ q, fields: 'files(id)', orderBy: 'createdTime', pageSize: 1, supportsAllDrives: true, includeItemsFromAllDrives: true })).data.files?.[0]?.id;

  let folder = await find(`'${DRIVE_ROOT_FOLDER_ID}' in parents and name = '${FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and trashed = false`);
  if (!folder) {
    folder = (await drive.files.create({
      requestBody: { name: FOLDER_NAME, mimeType: FOLDER_MIME, parents: [DRIVE_ROOT_FOLDER_ID] },
      fields: 'id',
      supportsAllDrives: true,
    })).data.id!;
  }
  const id = await find(`'${folder}' in parents and name = '${STATE_FILE}' and trashed = false`);
  if (id) return id;
  return (await drive.files.create({
    requestBody: { name: STATE_FILE, mimeType: 'application/json', parents: [folder] },
    media: { mimeType: 'application/json', body: JSON.stringify({ ok: true, checkedAt: new Date(0).toISOString() }) },
    fields: 'id',
    supportsAllDrives: true,
  })).data.id!;
}

async function readState(id: string): Promise<HealthState> {
  const res = await getDriveService().files.get({ fileId: id, alt: 'media', supportsAllDrives: true });
  return (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as HealthState;
}

async function writeState(id: string, state: HealthState) {
  await getDriveService().files.update({
    fileId: id,
    media: { mimeType: 'application/json', body: JSON.stringify(state) },
    supportsAllDrives: true,
  });
}

/** Lo que hay que hacer, según el motivo del fallo. */
function advice(error: string): string {
  if (/PC del estudio/i.test(error)) {
    return 'Las canciones de YouTube y Spotify se bajan con el PC del estudio. Enciéndelo e inicia sesión en Windows: lo que esté en espera se bajará solo. Si está encendido, pídele a Claude que mire scripts/home-downloader.log.';
  }
  return 'Pídele a Claude que lo revise con este error.';
}

async function notify(error: string) {
  const start = new Date(Date.now() + 5 * 60 * 1000);
  const end = new Date(start.getTime() + 15 * 60 * 1000);
  await getCalendarService().events.insert({
    calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary',
    requestBody: {
      summary: '⚠️ El descargador de MP3 ha dejado de funcionar',
      description: `${advice(error)}\n\nError: ${error.slice(0, 800)}\n\n(Aviso automático de EZY. No se repetirá hasta que vuelva a funcionar y se rompa otra vez.)`,
      start: { dateTime: start.toISOString(), timeZone: TIME_ZONE },
      end: { dateTime: end.toISOString(), timeZone: TIME_ZONE },
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: 0 },
          { method: 'email', minutes: 0 },
        ],
      },
    },
  });
}

const problem = async (what: string, test: () => Promise<unknown>): Promise<string | null> => {
  for (let attempt = 0; ; attempt++) {
    try {
      await test();
      return null;
    } catch (err) {
      if (err instanceof WaitingError) return err.reason;
      // Un fallo puntual no es una avería
      if (attempt >= 1) return `${what}: ${(err as Error)?.message || err}`;
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
};

async function checkAll(): Promise<{ errors: string[]; limited: boolean; pc: boolean }> {
  const options = { format: 'mp3', quality: '320' } as const;
  const home = await homeStatus();
  const results = await Promise.all([
    problem('SoundCloud', () => getSong({ source: 'soundcloud', url: TEST_SOUNDCLOUD, title: 'Forss - Flickermood' }, options)),
    problem('Spotify', async () => {
      const song = await getSpotifyTrack(TEST_SPOTIFY);
      if (!(await findSongOnYouTube(song)).length) throw new Error('no encuentra la canción de prueba en YouTube');
    }),
    home.online ? problem('YouTube', () => downloadVideo(TEST_VIDEOS[new Date().getUTCDate() % TEST_VIDEOS.length], options)) : null,
  ]);
  const errors = results.filter((r): r is string => !!r && !['limite', 'trabajando', 'pc-apagado'].includes(r));
  const daysOff = home.lastSeen ? (Date.now() - home.lastSeen) / 86_400_000 : Infinity;
  if (daysOff > MAX_DAYS_OFF) errors.push(`El PC del estudio lleva ${Number.isFinite(daysOff) ? `${Math.floor(daysOff)} días` : 'mucho'} sin conectarse`);
  return { errors, limited: results.includes('limite'), pc: home.online };
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const [check] = await Promise.all([checkAll(), cleanDeliveries().catch(() => 0)]);

  try {
    const id = await stateFileId();
    const previous = await readState(id).catch(() => ({ ok: true } as HealthState));
    const now = new Date().toISOString();
    if (check.limited && previous.limited) check.errors.push('YouTube lleva más de un día limitando las descargas del PC del estudio');
    const error = check.errors.join(' | ');

    if (!error) {
      await writeState(id, { ok: true, checkedAt: now, limited: check.limited });
      return NextResponse.json({ ok: true, at: now, pc: check.pc, limited: check.limited });
    }

    const firstFailure = previous.ok !== false;
    if (firstFailure) await notify(error);
    await writeState(id, { ok: false, checkedAt: now, failingSince: previous.failingSince || now, lastError: error, limited: check.limited });
    return NextResponse.json({ ok: false, notified: firstFailure, error }, { status: 200 });
  } catch (err) {
    console.error('[api/cron/downloader-health]', err);
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
