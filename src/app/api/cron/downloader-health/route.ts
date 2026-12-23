import { NextResponse } from 'next/server';
import { getDriveService } from '@/lib/drive';
import { getCalendarService } from '@/lib/calendarAuth';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';
import { isCronAuthorized } from '@/lib/instagram/secrets';
import { downloadVerifiedVideo, downloadUrlViaYtdlp } from '../../tools/ytdl/reliable';
import { getYouTubeVideoId } from '../../tools/ytdl/engines';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Comprobación diaria del descargador (cron de Vercel).
 *
 * Descarga de verdad un vídeo corto y estable de YouTube por el mismo camino que usan
 * el estudio y los portales. Solo avisa cuando deja de funcionar: crea un evento en el
 * Google Calendar del estudio (alerta en el móvil y email de Google) con el motivo y qué
 * hacer. Mientras siga roto no repite el aviso; cuando vuelve a ir, se rearma.
 *
 * No gasta Fast Origin Transfer: el audio de prueba nunca sale de la función.
 * Estado en Drive: 00_SISTEMA/estado-descargador.json.
 */

// Una canción normal, muy vista y que no va a desaparecer. No usar "Me at the zoo"
// (jNQXAC9IVRw): YouTube lo bloquea al servidor aunque el resto de canciones bajen bien.
const TEST_VIDEO_ID = 'dQw4w9WgXcQ';
const STATE_FILE = 'estado-descargador.json';
const FOLDER_NAME = '00_SISTEMA';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const TIME_ZONE = 'Europe/Madrid';

interface HealthState {
  ok: boolean;
  checkedAt: string;
  failingSince?: string;
  lastError?: string;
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
  if (/PC de casa|confirm you.re not a bot|Sign in to confirm/i.test(error)) {
    return [
      'La descarga se hace desde el PC de casa y no está respondiendo.',
      '',
      '1. Enciende el PC, comprueba que tiene internet e inicia sesión en Windows.',
      '2. Si sigue igual, pídele a Claude que revise el programa (scripts/home-downloader.mjs, registro en scripts/home-downloader.log).',
    ].join('\n');
  }
  if (/pide verificación/i.test(error)) {
    return 'El PC funciona, pero YouTube ha pedido verificación en el vídeo de prueba. Suele pasarse solo; si mañana sigue igual, pídele a Claude que lo revise.';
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

async function checkOnce(): Promise<string | null> {
  try {
    await downloadVerifiedVideo(TEST_VIDEO_ID, { format: 'mp3', quality: '128' });
    return null;
  } catch (err) {
    return (err as Error)?.message || String(err);
  }
}

/** Diagnóstico a mano: `?url=…&motor=nube|cookies|completo` prueba un enlace y no guarda ni avisa de nada. */
async function diagnose(url: string, motor: string) {
  if (!/^https:\/\/([a-z]+\.)?(youtube|soundcloud)\.com\//.test(url)) return { ok: false, error: 'Enlace no admitido' };
  const started = Date.now();
  const options = { format: 'mp3', quality: '320' } as const;
  try {
    const videoId = getYouTubeVideoId(url);
    const audio = motor === 'completo' && videoId
      ? await downloadVerifiedVideo(videoId, options)
      : await downloadUrlViaYtdlp(url, options, { useCookies: motor === 'cookies', videoId });
    return { ok: true, engine: audio.engine, seconds: audio.durationSeconds, bytes: audio.buffer.length, ms: Date.now() - started };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e).slice(0, 300), ms: Date.now() - started };
  }
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const testUrl = searchParams.get('url');
  if (testUrl) return NextResponse.json(await diagnose(testUrl, searchParams.get('motor') || 'nube'));

  // Un fallo puntual no es una avería: se reintenta una vez antes de dar la alarma.
  let error = await checkOnce();
  if (error) {
    await new Promise((r) => setTimeout(r, 20_000));
    error = await checkOnce();
  }

  try {
    const id = await stateFileId();
    const previous = await readState(id).catch(() => ({ ok: true } as HealthState));
    const now = new Date().toISOString();

    if (!error) {
      await writeState(id, { ok: true, checkedAt: now });
      return NextResponse.json({ ok: true, at: now });
    }

    const firstFailure = previous.ok !== false;
    if (firstFailure) await notify(error);
    await writeState(id, { ok: false, checkedAt: now, failingSince: previous.failingSince || now, lastError: error });
    return NextResponse.json({ ok: false, notified: firstFailure, error }, { status: 200 });
  } catch (err) {
    console.error('[api/cron/downloader-health]', err);
    return NextResponse.json({ ok: !error, error: (err as Error).message }, { status: 500 });
  }
}
