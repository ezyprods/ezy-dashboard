import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureBinaries } from './binaries';
import { SongError, WaitingError, isBotCheck, permanentReason, type WaitReason } from './errors';
import { downloadViaHome, enqueue, findReady, homeStatus, readHomeAudio, type HomeFile } from './home';
import { splitTitle, type Song } from './match';
import { processAudioBuffer, type AudioProcessOptions } from './processor';
import { findSameSongOnSoundCloud } from './soundcloud';
import { assertCompleteAudio } from './verify';
import { findSongOnYouTube, searchVideos, videoInfo, videoUrl } from './youtube';

/**
 * La única forma en que el descargador consigue una canción. Todo archivo se descodifica entero y
 * se compara con la duración del original antes de entregarlo (verify.ts): nunca sale cortado.
 *
 * YouTube:    PC del estudio, si está → servidor → la misma grabación en SoundCloud → `espera`:
 *             la consigue el navegador de quien la pide (src/lib/browserRecorder.ts), sin otro ordenador.
 * SoundCloud: servidor → YouTube si allí está protegida o solo hay un fragmento.
 * Spotify:    no da el audio; se busca la misma canción en YouTube y sigue el mismo camino.
 */

export interface VerifiedAudio {
  buffer: Buffer;
  format: string;
  mimeType: string;
  durationSeconds: number;
}

export interface SongResult {
  /** Audio listo en Drive tal cual lo dejó el PC: se entrega sin pasar por el servidor. */
  drive?: HomeFile;
  audio?: VerifiedAudio;
  engine: 'pc' | 'servidor' | 'soundcloud';
}

export interface Hooks {
  /** Como si el PC del estudio no existiera: para comprobar que todo funciona sin él. */
  skipHome?: boolean;
  /** El navegador que la pide la sabe grabar: no hace falta dejársela pedida al PC para cuando se encienda. */
  browserRecords?: boolean;
  /** La baja el programa de su ordenador (src/lib/localHelper.ts): aquí solo se busca qué vídeo es. */
  onlyFind?: boolean;
  onProgress?: (percent: number) => void;
}

const HOME_WAIT_MS = 170_000;
const YTDLP_TIMEOUT_MS = 100_000;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function removeByPrefix(prefix: string) {
  const files = await fs.promises.readdir(os.tmpdir()).catch(() => [] as string[]);
  await Promise.all(files.filter((f) => f.startsWith(prefix)).map((f) => fs.promises.unlink(path.join(os.tmpdir(), f)).catch(() => {})));
}

/** Baja una dirección con yt-dlp en el propio servidor y comprueba que está entera. */
export async function downloadUrlViaYtdlp(
  targetUrl: string,
  options: AudioProcessOptions,
  opts: Hooks & { expectedSeconds?: number | null } = {},
): Promise<VerifiedAudio> {
  const { ytdlpPath, ffmpegPath } = await ensureBinaries();
  const prefix = `ytdlp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const args = [
    '--no-warnings', '--no-playlist', '--js-runtimes', `node:${process.execPath}`,
    // SoundCloud ofrece a veces solo un fragmento de 30 s: nunca vale
    '-f', 'bestaudio[format_id!*=preview]/best[format_id!*=preview]',
    '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '0',
    '--ffmpeg-location', ffmpegPath,
    '--retries', '5', '--fragment-retries', '10', '--socket-timeout', '20',
    '--output', path.join(os.tmpdir(), `${prefix}.%(ext)s`),
    '--print', 'after_move:EZYDUR=%(duration)s',
    '--progress', '--newline',
    '--', targetUrl,
  ];

  try {
    let reported: number | null = null;
    await new Promise<void>((resolve, reject) => {
      const proc = spawn(ytdlpPath, args);
      const killer = setTimeout(() => proc.kill('SIGKILL'), YTDLP_TIMEOUT_MS);
      let stderr = '';
      let tail = '';
      proc.stdout.on('data', (data: Buffer) => {
        tail = (tail + data).slice(-2000);
        const percent = String(data).match(/\[download\]\s+(\d+(\.\d+)?)%/);
        if (percent) opts.onProgress?.(parseFloat(percent[1]));
        reported = Number(tail.match(/EZYDUR=([\d.]+)/)?.[1]) || reported;
      });
      proc.stderr.on('data', (data: Buffer) => { stderr += data; });
      proc.on('error', (err) => { clearTimeout(killer); reject(new Error(`yt-dlp no arranca: ${err.message}`)); });
      proc.on('close', (code) => {
        clearTimeout(killer);
        if (code === 0) return resolve();
        reject(new Error(stderr.split('\n').filter((l) => /error/i.test(l)).pop()?.trim() || `yt-dlp terminó con código ${code}`));
      });
    });

    const raw = await fs.promises.readFile(path.join(os.tmpdir(), `${prefix}.mp3`));
    // La duración pedida manda sobre la que dice la página: así un fragmento nunca pasa por canción
    const expected = opts.expectedSeconds || reported;
    const measured = await assertCompleteAudio(ffmpegPath, raw, expected);
    return await finish(raw, options, expected ?? measured.decodedSeconds, measured.decodedSeconds);
  } finally {
    await removeByPrefix(prefix);
  }
}

/** Formato y efectos pedidos; si cambian el archivo, se vuelve a comprobar. */
export async function finish(raw: Buffer, options: AudioProcessOptions, expected: number | null, rawSeconds: number): Promise<VerifiedAudio> {
  const processed = await processAudioBuffer(raw, options);
  if (processed.buffer === raw) return { ...processed, durationSeconds: rawSeconds };
  const { ffmpegPath } = await ensureBinaries();
  // Quitar silencios acorta la canción a propósito: ahí no hay duración de referencia
  const m = await assertCompleteAudio(ffmpegPath, processed.buffer, options.trimSilence ? null : expected, processed.format);
  return { ...processed, durationSeconds: m.decodedSeconds };
}

const isPlain = (o: AudioProcessOptions) => (o.format || 'mp3') === 'mp3' && (o.quality || '320') === '320' && !o.normalize && !o.trimSilence;

async function fromHome(file: HomeFile, options: AudioProcessOptions): Promise<SongResult> {
  if (file.verifiedSeconds && isPlain(options)) return { drive: file, engine: 'pc' };
  const buffer = await readHomeAudio(file.id);
  const { ffmpegPath } = await ensureBinaries();
  const measured = await assertCompleteAudio(ffmpegPath, buffer, file.expectedSeconds);
  return { audio: await finish(buffer, options, file.expectedSeconds, measured.decodedSeconds), engine: 'pc' };
}

/** Un vídeo de YouTube. Lanza WaitingError si ahora no se puede y SongError si no se va a poder nunca. */
export async function downloadVideo(videoId: string, options: AudioProcessOptions, hooks: Hooks = {}): Promise<SongResult> {
  const ready = hooks.skipHome ? null : await findReady(videoId);
  if (ready) return fromHome(ready, options);

  const home = hooks.skipHome ? { online: false, limitedUntil: null } : await homeStatus();
  let reason: WaitReason = home.online ? 'limite' : 'pc-apagado';
  let homeFailed = false; // falló por algo que no se arregla esperando
  if (home.online && !home.limitedUntil) {
    try {
      const file = await downloadViaHome(videoId, HOME_WAIT_MS, (ms) => hooks.onProgress?.(Math.min(85, 15 + ms / 400)));
      return await fromHome(file, options);
    } catch (e) {
      if (e instanceof SongError) throw e;
      if (e instanceof WaitingError) {
        if (e.reason === 'trabajando') throw e;
        reason = e.reason;
      } else homeFailed = true;
      console.warn(`[ytdl] PC del estudio, ${videoId}:`, errMsg(e));
    }
  }

  try {
    return { audio: await downloadUrlViaYtdlp(videoUrl(videoId), options, hooks), engine: 'servidor' };
  } catch (e) {
    const message = errMsg(e);
    console.warn(`[ytdl] servidor, ${videoId}:`, message);
    const permanent = isBotCheck(message) ? null : permanentReason(message);
    if (permanent) throw new SongError(permanent);
    if (homeFailed && !isBotCheck(message)) throw e;
  }
  // Dejarla pedida es un extra: si Drive falla, el navegador la consigue igual
  if (!hooks.skipHome && !hooks.browserRecords) await enqueue(videoId).catch((e) => console.warn(`[ytdl] no se pudo dejar pedida ${videoId}:`, errMsg(e)));
  throw new WaitingError(reason, videoId);
}

export interface SongRequest {
  source: 'youtube' | 'spotify' | 'soundcloud' | 'search' | 'other';
  url: string;
  title: string;
  artist?: string;
  track?: string;
  seconds?: number | null;
  /** Vídeo ya elegido (enlace de YouTube, o el de un intento anterior). */
  videoId?: string | null;
  /** SoundCloud: false si allí solo hay un fragmento o está protegida. */
  complete?: boolean;
}

async function videoLength(videoId: string, title: string): Promise<number | null> {
  return (await searchVideos(title)).find((v) => v.videoId === videoId)?.seconds ?? null;
}

export async function getSong(req: SongRequest, options: AudioProcessOptions, hooks: Hooks = {}): Promise<SongResult> {
  const named = req.track ? { artist: req.artist || '', track: req.track } : splitTitle(req.title);
  const song: Song = { ...named, seconds: req.seconds || null };

  if (req.source === 'other') return { audio: await downloadUrlViaYtdlp(req.url, options, hooks), engine: 'servidor' };

  if (req.source === 'soundcloud' && req.complete !== false && !req.videoId) {
    try {
      return { audio: await downloadUrlViaYtdlp(req.url, options, { ...hooks, expectedSeconds: song.seconds }), engine: 'soundcloud' };
    } catch (e) {
      console.warn(`[ytdl] SoundCloud, ${req.url}:`, errMsg(e));
    }
  }

  const videoIds = req.videoId ? [req.videoId] : (await findSongOnYouTube(song)).slice(0, 3).map((v) => v.videoId);
  if (!videoIds.length) throw new SongError(`No encuentro «${req.title}» en YouTube. Prueba a pegar el enlace del vídeo.`);

  if (hooks.onlyFind) {
    const found = new WaitingError('pc-apagado', videoIds[0]);
    found.alternatives = videoIds.slice(1);
    throw found;
  }

  let failure: unknown = null;
  for (const videoId of videoIds) {
    try {
      return await downloadVideo(videoId, options, hooks);
    } catch (e) {
      failure = e;
      if (!(e instanceof SongError)) break; // si YouTube no deja ahora, tampoco dejará con otro vídeo
    }
  }

  // YouTube no deja ahora: si la misma grabación está entera en SoundCloud, vale igual
  if (req.source !== 'soundcloud' && !(failure instanceof WaitingError && failure.reason === 'trabajando')) {
    try {
      const videoId = videoIds[0];
      const info = req.source === 'youtube' && !song.artist ? await videoInfo(videoId) : null;
      const wanted: Song = {
        artist: song.artist || info?.author.replace(/ - topic$/i, '') || '',
        track: song.track,
        seconds: song.seconds ?? await videoLength(videoId, req.title),
      };
      const same = await findSameSongOnSoundCloud(wanted);
      if (same) return { audio: await downloadUrlViaYtdlp(same.url, options, { ...hooks, expectedSeconds: same.seconds }), engine: 'soundcloud' };
    } catch (e) {
      console.warn(`[ytdl] alternativa en SoundCloud, «${req.title}»:`, errMsg(e));
    }
  }
  if (failure instanceof WaitingError) {
    const { videoId } = failure;
    const others = req.source === 'youtube' && song.artist ? (await findSongOnYouTube(song).catch(() => [])).slice(0, 3).map((v) => v.videoId) : videoIds;
    failure.alternatives = others.filter((id) => id !== videoId);
  }
  throw failure;
}
