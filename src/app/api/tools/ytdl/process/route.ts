import { requireStudioOrPortalTool } from '@/lib/routeAuth';
import { safeName } from '@/lib/songDownload';
import { publishCopy, publishDelivery } from '../deliver';
import { SongError, WaitingError, isBotCheck, permanentReason } from '../errors';
import { expandLink, parseLink } from '../links';
import { cleanVideoTitle } from '../match';
import type { AudioProcessOptions } from '../processor';
import { getSong, type SongRequest } from '../reliable';
import { resolveSoundCloud, songTitle } from '../soundcloud';
import { getSpotifyTrack, isUnresolvedSpotifyTitle } from '../spotify_playlist';
import { videoInfo } from '../youtube';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const FORMATS = ['mp3', 'wav', 'flac', 'm4a'] as const;
const QUALITIES = ['320', '256', '192', '128'] as const;
const text = (v: unknown, max = 400) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Completa lo que falte de la canción según de dónde venga el enlace. */
async function describe(body: Record<string, unknown>): Promise<SongRequest & { thumbnail: string }> {
  const link = await expandLink(parseLink(text(body.url, 2000)));
  const base = {
    title: text(body.title), artist: text(body.artist), track: text(body.track),
    seconds: Number(body.seconds) || null, videoId: /^[\w-]{11}$/.test(text(body.videoId)) ? text(body.videoId) : null,
    thumbnail: text(body.thumbnail, 1000),
  };
  if (link.kind === 'search') return { ...base, source: 'search', url: '', title: base.title || link.query };
  if (link.kind === 'youtube') {
    if (!link.videoId) throw new SongError('Este enlace de YouTube no es de un vídeo.');
    // Sin título (acceso rápido del inicio): el del vídeo, no su código
    const info = base.title ? null : await videoInfo(link.videoId);
    return {
      ...base, source: 'youtube', url: link.url, videoId: link.videoId,
      title: base.title || (info ? cleanVideoTitle(info.title, info.author) : `YouTube ${link.videoId}`), thumbnail: base.thumbnail || info?.thumbnail || '',
    };
  }
  if (link.kind === 'spotify') {
    if (base.track && base.artist && !isUnresolvedSpotifyTitle(base.title)) return { ...base, source: 'spotify', url: link.url };
    const t = await getSpotifyTrack(link.url);
    const title = !base.title || isUnresolvedSpotifyTitle(base.title) ? t.title : base.title;
    return { ...base, source: 'spotify', url: link.url, title, artist: t.artist, track: t.track, seconds: t.seconds, thumbnail: base.thumbnail || t.thumbnail };
  }
  if (link.kind === 'soundcloud') {
    const track = (await resolveSoundCloud(link.url))?.track;
    if (!track) throw new SongError('Esta canción de SoundCloud es privada o ya no existe.');
    return {
      ...base, source: 'soundcloud', url: track.url, title: base.title || songTitle(track.artist, track.title),
      artist: track.artist, track: track.title, seconds: track.seconds, complete: track.complete, thumbnail: base.thumbnail || track.thumbnail,
    };
  }
  return { ...base, source: 'other', url: link.url, title: base.title || 'Audio' };
}

/**
 * Consigue una canción y la deja lista en Drive. Responde con una línea JSON por paso y termina
 * siempre con una de estas: `listo` (con la dirección), `espera` o `error`. Todo ocurre en esta
 * petición: no depende de que la siguiente caiga en el mismo servidor.
 */
export async function POST(req: Request) {
  const denied = await requireStudioOrPortalTool('downloader');
  if (denied) return denied;
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const options: AudioProcessOptions = {
    format: FORMATS.find((f) => f === body.format) || 'mp3',
    quality: QUALITIES.find((q) => q === body.quality) || '320',
    normalize: body.normalize === true,
    trimSilence: body.trimSilence === true,
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (data: object) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(`${JSON.stringify(data)}\n`)); } catch { open = false; }
      };
      // Mantiene viva la conexión mientras el PC trabaja
      let percent = 5;
      const progress = (p: number) => { percent = Math.max(percent, Math.min(90, Math.round(p))); };
      const heartbeat = setInterval(() => send({ tipo: 'progreso', progreso: percent }), 2000);
      let song: Awaited<ReturnType<typeof describe>> | null = null;
      try {
        song = await describe(body);
        progress(12);
        send({ tipo: 'progreso', progreso: percent, titulo: song.title, miniatura: song.thumbnail });
        const result = await getSong(song, options, { skipHome: body.sinPc === true, browserRecords: body.graba === true, onlyFind: body.ayudante === true, onProgress: (p) => progress(12 + p * 0.75) });
        progress(90);
        const name = `${safeName(song.title)}.${result.audio?.format || 'mp3'}`;
        const delivery = result.drive ? await publishCopy(result.drive.id, name) : await publishDelivery(result.audio!.buffer, name, result.audio!.mimeType);
        const seconds = result.drive?.verifiedSeconds ?? result.audio?.durationSeconds;
        console.log(`[ytdl] listo «${song.title}» por ${result.engine}, ${seconds?.toFixed(0)} s`);
        send({ tipo: 'listo', id: delivery.fileId, enlace: delivery.url, nombre: name, titulo: song.title, miniatura: song.thumbnail, segundos: seconds, motor: result.engine });
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        if (e instanceof WaitingError) {
          send({ tipo: 'espera', motivo: e.reason, mensaje: raw, videoId: e.videoId, alternativas: e.alternatives, titulo: song?.title, miniatura: song?.thumbnail });
        } else {
          console.error('[ytdl/process]', text(body.url), raw);
          const permanent = e instanceof SongError ? raw : isBotCheck(raw) ? null : permanentReason(raw);
          send({ tipo: 'error', error: permanent || 'No se pudo descargar esta canción. Inténtalo de nuevo en un momento.', definitivo: !!permanent, detalle: raw.slice(0, 200) });
        }
      } finally {
        clearInterval(heartbeat);
        if (open) try { controller.close(); } catch {}
      }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
